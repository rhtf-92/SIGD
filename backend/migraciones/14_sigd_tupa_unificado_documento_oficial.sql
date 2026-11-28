-- ==============================================================================
-- Migración 14: Corrección Arquitectónica Integral - UN SOLO TUPA INSTITUCIONAL
-- Reconstrucción fidedigna basada en TUPAOFICAL-SUIZA.pdf (72 conceptos oficiales)
-- ==============================================================================

CREATE SCHEMA IF NOT EXISTS sigd_doc;

-- 1. Respaldos lógicos previos (Regla de oro de gobernanza y protección de datos)
CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_institucional_backup_pre_unificacion AS 
  SELECT * FROM sigd_doc.catalogo_institucional;

CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_institucional_version_backup_pre_unificacion AS 
  SELECT * FROM sigd_doc.catalogo_institucional_version;

CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_publicacion_backup_pre_unificacion AS 
  SELECT * FROM sigd_doc.catalogo_publicacion;

CREATE TABLE IF NOT EXISTS sigd_doc.catalogo_publicacion_item_backup_pre_unificacion AS 
  SELECT * FROM sigd_doc.catalogo_publicacion_item;

-- 2. Incorporar columna pagina_origen (1 a 5) para auditoría y trazabilidad oficial
ALTER TABLE sigd_doc.catalogo_institucional
  ADD COLUMN IF NOT EXISTS pagina_origen INT NULL CHECK (pagina_origen BETWEEN 1 AND 5);

ALTER TABLE sigd_doc.catalogo_institucional_version
  ADD COLUMN IF NOT EXISTS pagina_origen INT NULL CHECK (pagina_origen BETWEEN 1 AND 5);

ALTER TABLE sigd_doc.catalogo_borrador_item
  ADD COLUMN IF NOT EXISTS pagina_origen INT NULL CHECK (pagina_origen BETWEEN 1 AND 5);

ALTER TABLE sigd_doc.catalogo_publicacion_item
  ADD COLUMN IF NOT EXISTS pagina_origen INT NULL CHECK (pagina_origen BETWEEN 1 AND 5);

CREATE INDEX IF NOT EXISTS ix_catalogo_inst_pagina ON sigd_doc.catalogo_institucional (pagina_origen);
CREATE INDEX IF NOT EXISTS ix_catalogo_pub_item_pagina ON sigd_doc.catalogo_publicacion_item (pagina_origen);

-- 3. Desactivar temporalmente triggers de inmutabilidad para reconciliación controlada
ALTER TABLE sigd_doc.catalogo_institucional DISABLE TRIGGER ALL;
ALTER TABLE sigd_doc.catalogo_institucional_version DISABLE TRIGGER ALL;
ALTER TABLE sigd_doc.catalogo_publicacion DISABLE TRIGGER ALL;
ALTER TABLE sigd_doc.catalogo_publicacion_item DISABLE TRIGGER ALL;

-- 4. Inactivar y desasociar registros espurios y duplicados de prueba (SUIZA-BSP-08-%, S.S.S)
UPDATE sigd_doc.catalogo_institucional
  SET vigente = false,
      nombre = '[DEPRECADO] ' || nombre
  WHERE codigo LIKE 'SUIZA-BSP-08-%' OR codigo = 'SUIZA-BSP-03-11';

DELETE FROM sigd_doc.catalogo_publicacion_item 
  WHERE catalogo_id IN (SELECT catalogo_id FROM sigd_doc.catalogo_institucional WHERE codigo LIKE 'SUIZA-BSP-08-%' OR codigo = 'SUIZA-BSP-03-11');

-- 5. Pasar todas las publicaciones de SUIZA-BSP a HISTORICO / NO VIGENTE
UPDATE sigd_doc.catalogo_publicacion
  SET vigente = false,
      estado_version = 'HISTORICO'
  WHERE codigo_catalogo = 'SUIZA-BSP';

-- 6. Reconciliar los 72 conceptos oficiales en catalogo_institucional y catalogo_institucional_version
DO $$
DECLARE
  v_cat_id UUID;
  v_ver_id UUID;
  v_pub_id UUID;
BEGIN
  -- Obtener o crear publicación oficial TUPA 2026-V1
  SELECT publicacion_id INTO v_pub_id
  FROM sigd_doc.catalogo_publicacion
  WHERE codigo_catalogo = 'TUPA' AND anio = 2026 AND numero_version = 1;

  IF v_pub_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_publicacion (
      codigo_catalogo, anio, numero_version, denominacion, total_conceptos,
      motivo, resolucion, fecha_resolucion, autoridad_emisora, verificado_por,
      fecha_verificacion, estado_version, estado_documental, vigente, vigente_desde, hash_integridad
    ) VALUES (
      'TUPA', 2026, 1, 'TUPA 2026 - INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA', 72,
      'Aprobación oficial del TUPA 2026 según Resolución Directoral N.° 048-2026-IESTP-SUIZA',
      'R.D. N.° 048-2026-IESTP-SUIZA', '2026-01-15', 'Dirección General IESTP Suiza',
      'Comisión Central TUPA 2026', now(), 'PUBLICADO', 'VALIDADO', true, '2026-01-01',
      'sha256-tupa-oficial-suiza-2026-v1-worm'
    ) RETURNING publicacion_id INTO v_pub_id;
  ELSE
    UPDATE sigd_doc.catalogo_publicacion
    SET denominacion = 'TUPA 2026 - INSTITUTO DE EDUCACIÓN SUPERIOR TECNOLÓGICO PÚBLICO SUIZA',
        total_conceptos = 72,
        resolucion = 'R.D. N.° 048-2026-IESTP-SUIZA',
        fecha_resolucion = '2026-01-15',
        autoridad_emisora = 'Dirección General IESTP Suiza',
        verificado_por = 'Comisión Central TUPA 2026',
        fecha_verificacion = now(),
        estado_version = 'PUBLICADO',
        estado_documental = 'VALIDADO',
        vigente = true,
        vigente_desde = '2026-01-01'
    WHERE publicacion_id = v_pub_id;
  END IF;

  -- Limpiar items de la publicación oficial para recrearlos con los 72 exactos
  DELETE FROM sigd_doc.catalogo_publicacion_item WHERE publicacion_id = v_pub_id;

  -- Concepto 01: Prácticas Iniciales
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '01';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '01', 'Prácticas Iniciales', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas',
      'Área Académica / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Prácticas Iniciales',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Gestión de Recursos Propios y Actividades Productivas',
        dependencia = 'Área Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 0.64 % UIT Vigente"]'::jsonb, '[{"tipo":"Única","monto":35,"descripcion":"Comprobante de Pago 0.64 % UIT Vigente"}]'::jsonb, 'S/. 35.00 (0.64% UIT)', 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 0.64 % UIT Vigente"]'::jsonb,
        tarifas = '[{"tipo":"Única","monto":35,"descripcion":"Comprobante de Pago 0.64 % UIT Vigente"}]'::jsonb,
        monto_texto = 'S/. 35.00 (0.64% UIT)',
        base_legal = 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '01', 'Prácticas Iniciales', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas', 'Área Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 0.64 % UIT Vigente"]'::jsonb, '[{"tipo":"Única","monto":35,"descripcion":"Comprobante de Pago 0.64 % UIT Vigente"}]'::jsonb, 'S/. 35.00 (0.64% UIT)',
    'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 02: Prácticas Intermedias
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '02';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '02', 'Prácticas Intermedias', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas',
      'Área Académica / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Prácticas Intermedias',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Gestión de Recursos Propios y Actividades Productivas',
        dependencia = 'Área Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 0.82 % UIT Vigente"]'::jsonb, '[{"tipo":"Única","monto":45,"descripcion":"Comprobante de Pago 0.82 % UIT Vigente"}]'::jsonb, 'S/. 45.00 (0.82% UIT)', 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 0.82 % UIT Vigente"]'::jsonb,
        tarifas = '[{"tipo":"Única","monto":45,"descripcion":"Comprobante de Pago 0.82 % UIT Vigente"}]'::jsonb,
        monto_texto = 'S/. 45.00 (0.82% UIT)',
        base_legal = 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '02', 'Prácticas Intermedias', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas', 'Área Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 0.82 % UIT Vigente"]'::jsonb, '[{"tipo":"Única","monto":45,"descripcion":"Comprobante de Pago 0.82 % UIT Vigente"}]'::jsonb, 'S/. 45.00 (0.82% UIT)',
    'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 03: Prácticas Finales
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '03';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '03', 'Prácticas Finales', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas',
      'Área Académica / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Prácticas Finales',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Gestión de Recursos Propios y Actividades Productivas',
        dependencia = 'Área Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 1.09 % UIT Vigente"]'::jsonb, '[{"tipo":"Única","monto":60,"descripcion":"Comprobante de Pago 1.09 % UIT Vigente"}]'::jsonb, 'S/. 60.00 (1.09% UIT)', 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 1.09 % UIT Vigente"]'::jsonb,
        tarifas = '[{"tipo":"Única","monto":60,"descripcion":"Comprobante de Pago 1.09 % UIT Vigente"}]'::jsonb,
        monto_texto = 'S/. 60.00 (1.09% UIT)',
        base_legal = 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '03', 'Prácticas Finales', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas', 'Área Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago del Derecho en Tesorería","Control en el Área Académica","Comprobante de Pago 1.09 % UIT Vigente"]'::jsonb, '[{"tipo":"Única","monto":60,"descripcion":"Comprobante de Pago 1.09 % UIT Vigente"}]'::jsonb, 'S/. 60.00 (1.09% UIT)',
    'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 04: Experiencias Formativas en Situaciones Reales de Trabajo (I, II, III y IV) Por cada Módulo
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '04';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '04', 'Experiencias Formativas en Situaciones Reales de Trabajo (I, II, III y IV) Por cada Módulo', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas',
      'Área Académica / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Experiencias Formativas en Situaciones Reales de Trabajo (I, II, III y IV) Por cada Módulo',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Gestión de Recursos Propios y Actividades Productivas',
        dependencia = 'Área Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Informe del Área Académica designando los Docentes responsables para las Supervisiones de Experiencias Formativas en Situaciones Reales de Trabajo","Pago del Derecho en Tesorería","Comprobante de Pago 0.84 % UIT Vigente"]'::jsonb, '[{"tipo":"Por Módulo","monto":46.5,"descripcion":"Comprobante de Pago 0.84 % UIT Vigente"}]'::jsonb, 'S/. 46.50 (0.84% UIT)', 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Informe del Área Académica designando los Docentes responsables para las Supervisiones de Experiencias Formativas en Situaciones Reales de Trabajo","Pago del Derecho en Tesorería","Comprobante de Pago 0.84 % UIT Vigente"]'::jsonb,
        tarifas = '[{"tipo":"Por Módulo","monto":46.5,"descripcion":"Comprobante de Pago 0.84 % UIT Vigente"}]'::jsonb,
        monto_texto = 'S/. 46.50 (0.84% UIT)',
        base_legal = 'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '04', 'Experiencias Formativas en Situaciones Reales de Trabajo (I, II, III y IV) Por cada Módulo', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Gestión de Recursos Propios y Actividades Productivas', 'Área Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Informe del Área Académica designando los Docentes responsables para las Supervisiones de Experiencias Formativas en Situaciones Reales de Trabajo","Pago del Derecho en Tesorería","Comprobante de Pago 0.84 % UIT Vigente"]'::jsonb, '[{"tipo":"Por Módulo","monto":46.5,"descripcion":"Comprobante de Pago 0.84 % UIT Vigente"}]'::jsonb, 'S/. 46.50 (0.84% UIT)',
    'Ley 28693 General del Sistema Nacional de Tesorería. Directiva de Tesorería.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 05: Certificado Modular (I, II, III y IV) Por cada Módulo
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '05';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '05', 'Certificado Modular (I, II, III y IV) Por cada Módulo', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Venta de Servicios', 'Certificaciones Modulares',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Certificado Modular (I, II, III y IV) Por cada Módulo',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Certificaciones Modulares',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Por Módulo","monto":100,"descripcion":"Emisión de Boleta de Venta"}]'::jsonb, 'S/. 100.00', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb,
        tarifas = '[{"tipo":"Por Módulo","monto":100,"descripcion":"Emisión de Boleta de Venta"}]'::jsonb,
        monto_texto = 'S/. 100.00',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '05', 'Certificado Modular (I, II, III y IV) Por cada Módulo', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Venta de Servicios', 'Certificaciones Modulares', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Por Módulo","monto":100,"descripcion":"Emisión de Boleta de Venta"}]'::jsonb, 'S/. 100.00',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 06: Certificado de Inglés
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '06';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '06', 'Certificado de Inglés', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Venta de Servicios', 'Certificaciones Idiomas',
      'Centro de Idiomas / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Certificado de Inglés',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Certificaciones Idiomas',
        dependencia = 'Centro de Idiomas / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Única","monto":100,"descripcion":"Emisión de Boleta de Venta"}]'::jsonb, 'S/. 100.00', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb,
        tarifas = '[{"tipo":"Única","monto":100,"descripcion":"Emisión de Boleta de Venta"}]'::jsonb,
        monto_texto = 'S/. 100.00',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '06', 'Certificado de Inglés', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Venta de Servicios', 'Certificaciones Idiomas', 'Centro de Idiomas / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Única","monto":100,"descripcion":"Emisión de Boleta de Venta"}]'::jsonb, 'S/. 100.00',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 07: Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos del IESTP ''SUIZA''
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '07';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '07', 'Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos del IESTP ''SUIZA''', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Centro de Idiomas',
      'Centro de Idiomas / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos del IESTP ''SUIZA''',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Centro de Idiomas',
        dependencia = 'Centro de Idiomas / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Paquete 4 meses Alumnos","monto":300,"descripcion":"Para alumnos regulares IESTP Suiza"}]'::jsonb, 'S/. 300.00', 'Ley 28693 General del Sistema Nacional de Tesorería.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb,
        tarifas = '[{"tipo":"Paquete 4 meses Alumnos","monto":300,"descripcion":"Para alumnos regulares IESTP Suiza"}]'::jsonb,
        monto_texto = 'S/. 300.00',
        base_legal = 'Ley 28693 General del Sistema Nacional de Tesorería.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '07', 'Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos del IESTP ''SUIZA''', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Centro de Idiomas', 'Centro de Idiomas / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Paquete 4 meses Alumnos","monto":300,"descripcion":"Para alumnos regulares IESTP Suiza"}]'::jsonb, 'S/. 300.00',
    'Ley 28693 General del Sistema Nacional de Tesorería.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 08: Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos Externos del IESTP ''SUIZA''
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '08';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '08', 'Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos Externos del IESTP ''SUIZA''', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Centro de Idiomas',
      'Centro de Idiomas / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos Externos del IESTP ''SUIZA''',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Centro de Idiomas',
        dependencia = 'Centro de Idiomas / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Paquete 4 meses Externos","monto":350,"descripcion":"Para alumnos externos"}]'::jsonb, 'S/. 350.00', 'Ley 28693 General del Sistema Nacional de Tesorería.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb,
        tarifas = '[{"tipo":"Paquete 4 meses Externos","monto":350,"descripcion":"Para alumnos externos"}]'::jsonb,
        monto_texto = 'S/. 350.00',
        base_legal = 'Ley 28693 General del Sistema Nacional de Tesorería.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '08', 'Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos Externos del IESTP ''SUIZA''', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Centro de Idiomas', 'Centro de Idiomas / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Paquete 4 meses Externos","monto":350,"descripcion":"Para alumnos externos"}]'::jsonb, 'S/. 350.00',
    'Ley 28693 General del Sistema Nacional de Tesorería.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 09: Examen de Suficiencia de Inglés y/o Portugués
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '09';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '09', 'Examen de Suficiencia de Inglés y/o Portugués', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Venta de Servicios', 'Centro de Idiomas',
      'Centro de Idiomas / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Examen de Suficiencia de Inglés y/o Portugués',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Centro de Idiomas',
        dependencia = 'Centro de Idiomas / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Única","monto":300,"descripcion":"Derecho de examen de suficiencia"}]'::jsonb, 'S/. 300.00', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb,
        tarifas = '[{"tipo":"Única","monto":300,"descripcion":"Derecho de examen de suficiencia"}]'::jsonb,
        monto_texto = 'S/. 300.00',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '09', 'Examen de Suficiencia de Inglés y/o Portugués', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Venta de Servicios', 'Centro de Idiomas', 'Centro de Idiomas / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Única","monto":300,"descripcion":"Derecho de examen de suficiencia"}]'::jsonb, 'S/. 300.00',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 10: CEPRETEC 2026
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '10';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '10', 'CEPRETEC 2026', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'CEPRETEC',
      'Coordinación CEPRETEC / Tesorería', 'Dirección General', true, 1
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'CEPRETEC 2026',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'CEPRETEC',
        dependencia = 'Coordinación CEPRETEC / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 1
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Matrícula Regular","monto":400,"descripcion":"CEPRETEC 2026 - Matrícula Regular"},{"tipo":"Último Mes","monto":200,"descripcion":"Matrícula Último Mes"},{"tipo":"Última Semana","monto":60,"descripcion":"Matrícula Última Semana"},{"tipo":"Simulacro","monto":50,"descripcion":"Solo Simulacro (C/U)"},{"tipo":"Guías","monto":40,"descripcion":"Venta de Guías"},{"tipo":"Cambio de Carrera","monto":10,"descripcion":"Cambio de Carrera antes del 1er Simulacro"}]'::jsonb, 'S/. 400.00 (Regular) / S/. 200.00 (Último Mes) / S/. 60.00 (Semana) / S/. 50.00 (Simulacro) / S/. 40.00 (Guías) / S/. 10.00 (Cambio)', 'Ley 28693 General del Sistema Nacional de Tesorería.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 1
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb,
        tarifas = '[{"tipo":"Matrícula Regular","monto":400,"descripcion":"CEPRETEC 2026 - Matrícula Regular"},{"tipo":"Último Mes","monto":200,"descripcion":"Matrícula Último Mes"},{"tipo":"Última Semana","monto":60,"descripcion":"Matrícula Última Semana"},{"tipo":"Simulacro","monto":50,"descripcion":"Solo Simulacro (C/U)"},{"tipo":"Guías","monto":40,"descripcion":"Venta de Guías"},{"tipo":"Cambio de Carrera","monto":10,"descripcion":"Cambio de Carrera antes del 1er Simulacro"}]'::jsonb,
        monto_texto = 'S/. 400.00 (Regular) / S/. 200.00 (Último Mes) / S/. 60.00 (Semana) / S/. 50.00 (Simulacro) / S/. 40.00 (Guías) / S/. 10.00 (Cambio)',
        base_legal = 'Ley 28693 General del Sistema Nacional de Tesorería.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 1
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '10', 'CEPRETEC 2026', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'CEPRETEC', 'Coordinación CEPRETEC / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en el Área de Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Matrícula Regular","monto":400,"descripcion":"CEPRETEC 2026 - Matrícula Regular"},{"tipo":"Último Mes","monto":200,"descripcion":"Matrícula Último Mes"},{"tipo":"Última Semana","monto":60,"descripcion":"Matrícula Última Semana"},{"tipo":"Simulacro","monto":50,"descripcion":"Solo Simulacro (C/U)"},{"tipo":"Guías","monto":40,"descripcion":"Venta de Guías"},{"tipo":"Cambio de Carrera","monto":10,"descripcion":"Cambio de Carrera antes del 1er Simulacro"}]'::jsonb, 'S/. 400.00 (Regular) / S/. 200.00 (Último Mes) / S/. 60.00 (Semana) / S/. 50.00 (Simulacro) / S/. 40.00 (Guías) / S/. 10.00 (Cambio)',
    'Ley 28693 General del Sistema Nacional de Tesorería.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 1
  );

  -- Concepto 11: Alquiler del Galpón Agrícola Para la Crianza de Pollos (Por Campaña)
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '11';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '11', 'Alquiler del Galpón Agrícola Para la Crianza de Pollos (Por Campaña)', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Área de Producción / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Alquiler del Galpón Agrícola Para la Crianza de Pollos (Por Campaña)',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Área de Producción / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud dirigida al Director del IESTP SUIZA","Suscripción del Contrato","Pago en tesorería de acuerdo al Contrato","Precio por Campaña"]'::jsonb, '[{"tipo":"Por Campaña","monto":500,"descripcion":"Precio por campaña"}]'::jsonb, 'S/. 500.00 por campaña', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud dirigida al Director del IESTP SUIZA","Suscripción del Contrato","Pago en tesorería de acuerdo al Contrato","Precio por Campaña"]'::jsonb,
        tarifas = '[{"tipo":"Por Campaña","monto":500,"descripcion":"Precio por campaña"}]'::jsonb,
        monto_texto = 'S/. 500.00 por campaña',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '11', 'Alquiler del Galpón Agrícola Para la Crianza de Pollos (Por Campaña)', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Área de Producción / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud dirigida al Director del IESTP SUIZA","Suscripción del Contrato","Pago en tesorería de acuerdo al Contrato","Precio por Campaña"]'::jsonb, '[{"tipo":"Por Campaña","monto":500,"descripcion":"Precio por campaña"}]'::jsonb, 'S/. 500.00 por campaña',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 12: Alquiler de Retroproyector
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '12';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '12', 'Alquiler de Retroproyector', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Alquiler de Retroproyector',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en tesorería"]'::jsonb, '[{"tipo":"Única","monto":100,"descripcion":"Alquiler de retroproyector"}]'::jsonb, 'S/. 100.00', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Única","monto":100,"descripcion":"Alquiler de retroproyector"}]'::jsonb,
        monto_texto = 'S/. 100.00',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '12', 'Alquiler de Retroproyector', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en tesorería"]'::jsonb, '[{"tipo":"Única","monto":100,"descripcion":"Alquiler de retroproyector"}]'::jsonb, 'S/. 100.00',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 13: Alquiler de Aulas-Diario
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '13';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '13', 'Alquiler de Aulas-Diario', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Alquiler de Aulas-Diario',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Diario","monto":150,"descripcion":"Alquiler diario por aula"}]'::jsonb, 'S/. 150.00 por día', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb,
        tarifas = '[{"tipo":"Diario","monto":150,"descripcion":"Alquiler diario por aula"}]'::jsonb,
        monto_texto = 'S/. 150.00 por día',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '13', 'Alquiler de Aulas-Diario', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Diario","monto":150,"descripcion":"Alquiler diario por aula"}]'::jsonb, 'S/. 150.00 por día',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 14: Alquiler de la Cancha de Fútbol-Diario
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '14';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '14', 'Alquiler de la Cancha de Fútbol-Diario', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Alquiler de la Cancha de Fútbol-Diario',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Diario","monto":100,"descripcion":"Alquiler diario de cancha deportiva"}]'::jsonb, 'S/. 100.00 por día', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb,
        tarifas = '[{"tipo":"Diario","monto":100,"descripcion":"Alquiler diario de cancha deportiva"}]'::jsonb,
        monto_texto = 'S/. 100.00 por día',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '14', 'Alquiler de la Cancha de Fútbol-Diario', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Diario","monto":100,"descripcion":"Alquiler diario de cancha deportiva"}]'::jsonb, 'S/. 100.00 por día',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 15: Alquiler de Ambientes para servicio de alimentación
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '15';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '15', 'Alquiler de Ambientes para servicio de alimentación', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Alquiler de Ambientes para servicio de alimentación',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud dirigida al Director del IESTP SUIZA","Suscripción del Contrato","Pago en tesorería de acuerdo al Contrato","Precios de acuerdo al Contrato S/. 50.00 a S/. 350.00"]'::jsonb, '[{"tipo":"Base Contrato","monto":1000,"descripcion":"Canon base de ambientes según contrato"},{"tipo":"Rango Menor","monto":50,"descripcion":"Cuota mínima contractual S/. 50.00"},{"tipo":"Rango Mayor","monto":350,"descripcion":"Cuota intermedia contractual S/. 350.00"}]'::jsonb, 'S/. 1,000.00 (Rango contractual: S/. 50.00 a S/. 350.00)', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud dirigida al Director del IESTP SUIZA","Suscripción del Contrato","Pago en tesorería de acuerdo al Contrato","Precios de acuerdo al Contrato S/. 50.00 a S/. 350.00"]'::jsonb,
        tarifas = '[{"tipo":"Base Contrato","monto":1000,"descripcion":"Canon base de ambientes según contrato"},{"tipo":"Rango Menor","monto":50,"descripcion":"Cuota mínima contractual S/. 50.00"},{"tipo":"Rango Mayor","monto":350,"descripcion":"Cuota intermedia contractual S/. 350.00"}]'::jsonb,
        monto_texto = 'S/. 1,000.00 (Rango contractual: S/. 50.00 a S/. 350.00)',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '15', 'Alquiler de Ambientes para servicio de alimentación', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud dirigida al Director del IESTP SUIZA","Suscripción del Contrato","Pago en tesorería de acuerdo al Contrato","Precios de acuerdo al Contrato S/. 50.00 a S/. 350.00"]'::jsonb, '[{"tipo":"Base Contrato","monto":1000,"descripcion":"Canon base de ambientes según contrato"},{"tipo":"Rango Menor","monto":50,"descripcion":"Cuota mínima contractual S/. 50.00"},{"tipo":"Rango Mayor","monto":350,"descripcion":"Cuota intermedia contractual S/. 350.00"}]'::jsonb, 'S/. 1,000.00 (Rango contractual: S/. 50.00 a S/. 350.00)',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 16: Alquiler del Auditorio
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '16';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '16', 'Alquiler del Auditorio', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Alquiler del Auditorio',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Por Evento/Día","monto":300,"descripcion":"Alquiler del auditorio institucional"}]'::jsonb, 'S/. 300.00', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb,
        tarifas = '[{"tipo":"Por Evento/Día","monto":300,"descripcion":"Alquiler del auditorio institucional"}]'::jsonb,
        monto_texto = 'S/. 300.00',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '16', 'Alquiler del Auditorio', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud dirigida al Director del IESTP SUIZA","Proveído a la Unidad Administrativa para su Autorización","Pago en tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Por Evento/Día","monto":300,"descripcion":"Alquiler del auditorio institucional"}]'::jsonb, 'S/. 300.00',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 17: Alquiler de Laboratorio de Cómputo a Terceros
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '17';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '17', 'Alquiler de Laboratorio de Cómputo a Terceros', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Alquiler de Laboratorio de Cómputo a Terceros',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Por hora y por cada equipo"]'::jsonb, '[{"tipo":"Por Hora y Máquina","monto":20,"descripcion":"Por hora y por cada equipo de cómputo"}]'::jsonb, 'S/. 20.00 por hora / equipo', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Por hora y por cada equipo"]'::jsonb,
        tarifas = '[{"tipo":"Por Hora y Máquina","monto":20,"descripcion":"Por hora y por cada equipo de cómputo"}]'::jsonb,
        monto_texto = 'S/. 20.00 por hora / equipo',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '17', 'Alquiler de Laboratorio de Cómputo a Terceros', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Por hora y por cada equipo"]'::jsonb, '[{"tipo":"Por Hora y Máquina","monto":20,"descripcion":"Por hora y por cada equipo de cómputo"}]'::jsonb, 'S/. 20.00 por hora / equipo',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 18: Venta Ambulatoria Diaria
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '18';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '18', 'Venta Ambulatoria Diaria', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Alquileres y Maquilcentro',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta Ambulatoria Diaria',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Alquileres y Maquilcentro',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud dirigida al Director","Proveído a la Unidad Administrativa para su Autorización","Pago en Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Diario","monto":20,"descripcion":"Derecho de venta ambulatoria diaria"}]'::jsonb, 'S/. 20.00 por día', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud dirigida al Director","Proveído a la Unidad Administrativa para su Autorización","Pago en Tesorería","Emisión de la B/V"]'::jsonb,
        tarifas = '[{"tipo":"Diario","monto":20,"descripcion":"Derecho de venta ambulatoria diaria"}]'::jsonb,
        monto_texto = 'S/. 20.00 por día',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '18', 'Venta Ambulatoria Diaria', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Alquileres y Maquilcentro', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud dirigida al Director","Proveído a la Unidad Administrativa para su Autorización","Pago en Tesorería","Emisión de la B/V"]'::jsonb, '[{"tipo":"Diario","monto":20,"descripcion":"Derecho de venta ambulatoria diaria"}]'::jsonb, 'S/. 20.00 por día',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 19: Venta de Mangos (Ciento)
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '19';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '19', 'Venta de Mangos (Ciento)', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Mangos (Ciento)',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Ciento","monto":15,"descripcion":"Ciento de mangos seleccionados"}]'::jsonb, 'S/. 15.00 por ciento', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb,
        tarifas = '[{"tipo":"Por Ciento","monto":15,"descripcion":"Ciento de mangos seleccionados"}]'::jsonb,
        monto_texto = 'S/. 15.00 por ciento',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '19', 'Venta de Mangos (Ciento)', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Ciento","monto":15,"descripcion":"Ciento de mangos seleccionados"}]'::jsonb, 'S/. 15.00 por ciento',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 20: Venta de Patos BB
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '20';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '20', 'Venta de Patos BB', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Patos BB',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Unidad","monto":15,"descripcion":"Pato BB por unidad"}]'::jsonb, 'S/. 15.00 por unidad', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad","monto":15,"descripcion":"Pato BB por unidad"}]'::jsonb,
        monto_texto = 'S/. 15.00 por unidad',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '20', 'Venta de Patos BB', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Unidad","monto":15,"descripcion":"Pato BB por unidad"}]'::jsonb, 'S/. 15.00 por unidad',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 21: Venta de Patos Pichones, de acuerdo al Tamaño
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '21';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '21', 'Venta de Patos Pichones, de acuerdo al Tamaño', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Patos Pichones, de acuerdo al Tamaño',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta","PICHONES HEMBRAS","PICHONES MACHOS"]'::jsonb, '[{"tipo":"Pichones Hembras","monto":30,"descripcion":"Pichones hembras por unidad"},{"tipo":"Pichones Machos","monto":40,"descripcion":"Pichones machos por unidad"}]'::jsonb, 'Hembras: S/. 30.00 / Machos: S/. 40.00', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta","PICHONES HEMBRAS","PICHONES MACHOS"]'::jsonb,
        tarifas = '[{"tipo":"Pichones Hembras","monto":30,"descripcion":"Pichones hembras por unidad"},{"tipo":"Pichones Machos","monto":40,"descripcion":"Pichones machos por unidad"}]'::jsonb,
        monto_texto = 'Hembras: S/. 30.00 / Machos: S/. 40.00',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '21', 'Venta de Patos Pichones, de acuerdo al Tamaño', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta","PICHONES HEMBRAS","PICHONES MACHOS"]'::jsonb, '[{"tipo":"Pichones Hembras","monto":30,"descripcion":"Pichones hembras por unidad"},{"tipo":"Pichones Machos","monto":40,"descripcion":"Pichones machos por unidad"}]'::jsonb, 'Hembras: S/. 30.00 / Machos: S/. 40.00',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 22: Venta de Pati Pollos
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '22';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '22', 'Venta de Pati Pollos', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 2
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Pati Pollos',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 2
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Unidad","monto":15,"descripcion":"Pati pollo por unidad"}]'::jsonb, 'S/. 15.00 por unidad', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 2
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad","monto":15,"descripcion":"Pati pollo por unidad"}]'::jsonb,
        monto_texto = 'S/. 15.00 por unidad',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 2
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '22', 'Venta de Pati Pollos', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Unidad","monto":15,"descripcion":"Pati pollo por unidad"}]'::jsonb, 'S/. 15.00 por unidad',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 2
  );

  -- Concepto 23: Venta de Patos adultos hembras
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '23';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '23', 'Venta de Patos adultos hembras', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 3
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Patos adultos hembras',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 3
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Unidad","monto":40,"descripcion":"Pato adulto hembra por unidad"}]'::jsonb, 'S/. 40.00 por unidad', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 3
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad","monto":40,"descripcion":"Pato adulto hembra por unidad"}]'::jsonb,
        monto_texto = 'S/. 40.00 por unidad',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 3
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '23', 'Venta de Patos adultos hembras', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Unidad","monto":40,"descripcion":"Pato adulto hembra por unidad"}]'::jsonb, 'S/. 40.00 por unidad',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 3
  );

  -- Concepto 24: Venta de Patos adultos machos
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '24';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '24', 'Venta de Patos adultos machos', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 3
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Patos adultos machos',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 3
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Normal","monto":50,"descripcion":"Pato adulto macho tamaño normal"},{"tipo":"Grande","monto":55,"descripcion":"Pato adulto macho tamaño grande"}]'::jsonb, 'Normal: S/. 50.00 / Grande: S/. 55.00', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 3
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb,
        tarifas = '[{"tipo":"Normal","monto":50,"descripcion":"Pato adulto macho tamaño normal"},{"tipo":"Grande","monto":55,"descripcion":"Pato adulto macho tamaño grande"}]'::jsonb,
        monto_texto = 'Normal: S/. 50.00 / Grande: S/. 55.00',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 3
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '24', 'Venta de Patos adultos machos', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Normal","monto":50,"descripcion":"Pato adulto macho tamaño normal"},{"tipo":"Grande","monto":55,"descripcion":"Pato adulto macho tamaño grande"}]'::jsonb, 'Normal: S/. 50.00 / Grande: S/. 55.00',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 3
  );

  -- Concepto 25: Venta de Porcino para consumo Kg
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '25';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '25', 'Venta de Porcino para consumo Kg', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 3
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Porcino para consumo Kg',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 3
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Kilogramo","monto":20,"descripcion":"Porcino para consumo por Kg"}]'::jsonb, 'S/. 20.00 por Kg', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 3
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb,
        tarifas = '[{"tipo":"Por Kilogramo","monto":20,"descripcion":"Porcino para consumo por Kg"}]'::jsonb,
        monto_texto = 'S/. 20.00 por Kg',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 3
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '25', 'Venta de Porcino para consumo Kg', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de Boleta de Venta"]'::jsonb, '[{"tipo":"Por Kilogramo","monto":20,"descripcion":"Porcino para consumo por Kg"}]'::jsonb, 'S/. 20.00 por Kg',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 3
  );

  -- Concepto 26: Venta de Porcino en Pie Kg
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '26';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '26', 'Venta de Porcino en Pie Kg', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 3
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Porcino en Pie Kg',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 3
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Emisión de B/V","REPRODUCTOR","CARNE"]'::jsonb, '[{"tipo":"Reproductor","monto":25,"descripcion":"Porcino reproductor en pie por Kg"},{"tipo":"Carne","monto":15,"descripcion":"Porcino para carne en pie por Kg"}]'::jsonb, 'Reproductor: S/. 25.00 / Carne: S/. 15.00 por Kg', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 3
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Emisión de B/V","REPRODUCTOR","CARNE"]'::jsonb,
        tarifas = '[{"tipo":"Reproductor","monto":25,"descripcion":"Porcino reproductor en pie por Kg"},{"tipo":"Carne","monto":15,"descripcion":"Porcino para carne en pie por Kg"}]'::jsonb,
        monto_texto = 'Reproductor: S/. 25.00 / Carne: S/. 15.00 por Kg',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 3
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '26', 'Venta de Porcino en Pie Kg', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Emisión de B/V","REPRODUCTOR","CARNE"]'::jsonb, '[{"tipo":"Reproductor","monto":25,"descripcion":"Porcino reproductor en pie por Kg"},{"tipo":"Carne","monto":15,"descripcion":"Porcino para carne en pie por Kg"}]'::jsonb, 'Reproductor: S/. 25.00 / Carne: S/. 15.00 por Kg',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 3
  );

  -- Concepto 27: Venta de Ganado Vacuno en pie Kg; EN PIE / CARCASA (SIN PATA, SIN CABEZA) KG
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '27';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '27', 'Venta de Ganado Vacuno en pie Kg; EN PIE / CARCASA (SIN PATA, SIN CABEZA) KG', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Bienes', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 3
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Venta de Ganado Vacuno en pie Kg; EN PIE / CARCASA (SIN PATA, SIN CABEZA) KG',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Bienes',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 3
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de B/V"]'::jsonb, '[{"tipo":"Carcasa","monto":20,"descripcion":"Carcasa (sin pata, sin cabeza) por Kg"},{"tipo":"En pie","monto":15,"descripcion":"Ganado vacuno en pie por Kg"}]'::jsonb, 'Carcasa: S/. 20.00 / En pie: S/. 15.00 por Kg', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 3
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de B/V"]'::jsonb,
        tarifas = '[{"tipo":"Carcasa","monto":20,"descripcion":"Carcasa (sin pata, sin cabeza) por Kg"},{"tipo":"En pie","monto":15,"descripcion":"Ganado vacuno en pie por Kg"}]'::jsonb,
        monto_texto = 'Carcasa: S/. 20.00 / En pie: S/. 15.00 por Kg',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 3
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '27', 'Venta de Ganado Vacuno en pie Kg; EN PIE / CARCASA (SIN PATA, SIN CABEZA) KG', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Bienes', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Entrega del bien en Proyectos","Papeleta de Autorización de salida Firmada por la Unidad Administrativa, Jefe (e) del Área de Proyectos Productivos y Jefe (e) de Abastecimiento y Patrimonio del IESTP SUIZA","Supervisión de salida del bien-vigilancia","Emisión de B/V"]'::jsonb, '[{"tipo":"Carcasa","monto":20,"descripcion":"Carcasa (sin pata, sin cabeza) por Kg"},{"tipo":"En pie","monto":15,"descripcion":"Ganado vacuno en pie por Kg"}]'::jsonb, 'Carcasa: S/. 20.00 / En pie: S/. 15.00 por Kg',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 3
  );

  -- Concepto 28: Servicio de Empadre
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '28';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '28', 'Servicio de Empadre', 'BIEN_SERVICIO_PRODUCTIVO', 'Venta de Servicios', 'Producción Agrícola y Pecuaria',
      'Área de Proyectos Productivos / Tesorería', 'Dirección General', true, 3
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Servicio de Empadre',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Venta de Servicios',
        sub_rubro = 'Producción Agrícola y Pecuaria',
        dependencia = 'Área de Proyectos Productivos / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 3
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Ejecución del Servicio","Pago en Tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Por Servicio","monto":50,"descripcion":"Servicio de empadre pecuario"}]'::jsonb, 'S/. 50.00', 'D.S Nº 028-2007-ED',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 3
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Ejecución del Servicio","Pago en Tesorería","Emisión de B/V"]'::jsonb,
        tarifas = '[{"tipo":"Por Servicio","monto":50,"descripcion":"Servicio de empadre pecuario"}]'::jsonb,
        monto_texto = 'S/. 50.00',
        base_legal = 'D.S Nº 028-2007-ED',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 3
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '28', 'Servicio de Empadre', 'BIEN_SERVICIO_PRODUCTIVO',
    'Venta de Servicios', 'Producción Agrícola y Pecuaria', 'Área de Proyectos Productivos / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Ejecución del Servicio","Pago en Tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Por Servicio","monto":50,"descripcion":"Servicio de empadre pecuario"}]'::jsonb, 'S/. 50.00',
    'D.S Nº 028-2007-ED', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 3
  );

  -- Concepto 29: FUT (Formulario Único de Trámite)
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '29';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '29', 'FUT (Formulario Único de Trámite)', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Trámites de Titulación',
      'Mesa de Partes / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'FUT (Formulario Único de Trámite)',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Trámites de Titulación',
        dependencia = 'Mesa de Partes / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago del derecho en Tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Formato FUT","monto":4,"descripcion":"0.07% de la UIT vigente"}]'::jsonb, 'S/. 4.00 (0.07% UIT)', 'Ley 27444 del Procedimiento Administrativo General.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago del derecho en Tesorería","Emisión de B/V"]'::jsonb,
        tarifas = '[{"tipo":"Formato FUT","monto":4,"descripcion":"0.07% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 4.00 (0.07% UIT)',
        base_legal = 'Ley 27444 del Procedimiento Administrativo General.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '29', 'FUT (Formulario Único de Trámite)', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Trámites de Titulación', 'Mesa de Partes / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago del derecho en Tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Formato FUT","monto":4,"descripcion":"0.07% de la UIT vigente"}]'::jsonb, 'S/. 4.00 (0.07% UIT)',
    'Ley 27444 del Procedimiento Administrativo General.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 30: Constancia de No Adeudar
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '30';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '30', 'Constancia de No Adeudar', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Trámites de Titulación',
      'Mesa de Partes / Secretaría Académica', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Constancia de No Adeudar',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Trámites de Titulación',
        dependencia = 'Mesa de Partes / Secretaría Académica',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Pago del derecho en Tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Constancia","monto":16.5,"descripcion":"0.30% de la UIT vigente"}]'::jsonb, 'S/. 16.50 (0.30% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Pago del derecho en Tesorería","Emisión de B/V"]'::jsonb,
        tarifas = '[{"tipo":"Constancia","monto":16.5,"descripcion":"0.30% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 16.50 (0.30% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '30', 'Constancia de No Adeudar', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Trámites de Titulación', 'Mesa de Partes / Secretaría Académica', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Pago del derecho en Tesorería","Emisión de B/V"]'::jsonb, '[{"tipo":"Constancia","monto":16.5,"descripcion":"0.30% de la UIT vigente"}]'::jsonb, 'S/. 16.50 (0.30% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 31: Derecho de Examen Profesional de Aplicación
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '31';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '31', 'Derecho de Examen Profesional de Aplicación', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Evaluación Profesional',
      'Unidad Académica / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Derecho de Examen Profesional de Aplicación',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Evaluación Profesional',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Constancia de No Adeudar","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Derecho Examen","monto":57,"descripcion":"1.04% de la UIT vigente"}]'::jsonb, 'S/. 57.00 (1.04% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Constancia de No Adeudar","Comprobante de Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Derecho Examen","monto":57,"descripcion":"1.04% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 57.00 (1.04% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '31', 'Derecho de Examen Profesional de Aplicación', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Evaluación Profesional', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Constancia de No Adeudar","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Derecho Examen","monto":57,"descripcion":"1.04% de la UIT vigente"}]'::jsonb, 'S/. 57.00 (1.04% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 32: Examen de Suficiencia Profesional
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '32';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '32', 'Examen de Suficiencia Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Evaluación Profesional',
      'Unidad Académica / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Examen de Suficiencia Profesional',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Evaluación Profesional',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Constancia de No Adeudar","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Derecho Examen","monto":57,"descripcion":"1.04% de la UIT vigente"}]'::jsonb, 'S/. 57.00 (1.04% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Constancia de No Adeudar","Comprobante de Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Derecho Examen","monto":57,"descripcion":"1.04% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 57.00 (1.04% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '32', 'Examen de Suficiencia Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Evaluación Profesional', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Constancia de No Adeudar","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Derecho Examen","monto":57,"descripcion":"1.04% de la UIT vigente"}]'::jsonb, 'S/. 57.00 (1.04% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 33: Expedición de Diploma de Título Profesional
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '33';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '33', 'Expedición de Diploma de Título Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Expedición de Título',
      'Secretaría General / Dirección General', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Expedición de Diploma de Título Profesional',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Expedición de Título',
        dependencia = 'Secretaría General / Dirección General',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Aprobación de Examen de Aplicación o Suficiencia","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Diploma de Título","monto":105,"descripcion":"1.91% de la UIT vigente"}]'::jsonb, 'S/. 105.00 (1.91% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Aprobación de Examen de Aplicación o Suficiencia","Comprobante de Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Diploma de Título","monto":105,"descripcion":"1.91% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 105.00 (1.91% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '33', 'Expedición de Diploma de Título Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Expedición de Título', 'Secretaría General / Dirección General', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Aprobación de Examen de Aplicación o Suficiencia","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Diploma de Título","monto":105,"descripcion":"1.91% de la UIT vigente"}]'::jsonb, 'S/. 105.00 (1.91% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 34: Certificado de Estudios Superiores
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '34';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '34', 'Certificado de Estudios Superiores', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Certificaciones Académicas',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Certificado de Estudios Superiores',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Certificaciones Académicas',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Fotografía tamaño pasaporte","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Certificado Completo","monto":124,"descripcion":"2.25% de la UIT vigente"}]'::jsonb, 'S/. 124.00 (2.25% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Fotografía tamaño pasaporte","Comprobante de Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Certificado Completo","monto":124,"descripcion":"2.25% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 124.00 (2.25% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '34', 'Certificado de Estudios Superiores', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Certificaciones Académicas', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Fotografía tamaño pasaporte","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Certificado Completo","monto":124,"descripcion":"2.25% de la UIT vigente"}]'::jsonb, 'S/. 124.00 (2.25% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 35: Visación de Certificados de Estudios Superiores
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '35';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '35', 'Visación de Certificados de Estudios Superiores', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Certificaciones Académicas',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Visación de Certificados de Estudios Superiores',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Certificaciones Académicas',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Certificados originales","Solicitud FUT","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Visación","monto":16,"descripcion":"0.29% de la UIT vigente"}]'::jsonb, 'S/. 16.00 (0.29% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Certificados originales","Solicitud FUT","Comprobante de Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Visación","monto":16,"descripcion":"0.29% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 16.00 (0.29% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '35', 'Visación de Certificados de Estudios Superiores', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Certificaciones Académicas', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Certificados originales","Solicitud FUT","Comprobante de Pago en Tesorería"]'::jsonb, '[{"tipo":"Visación","monto":16,"descripcion":"0.29% de la UIT vigente"}]'::jsonb, 'S/. 16.00 (0.29% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 36: Caligrafiado de Título Profesional
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '36';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '36', 'Caligrafiado de Título Profesional', 'BIEN_SERVICIO_PRODUCTIVO', 'Proceso de Titulación', 'Servicios de Titulación',
      'Secretaría General / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Caligrafiado de Título Profesional',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Servicios de Titulación',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Derecho de trámite de titulación aprobado","Pago en Tesorería"]'::jsonb, '[{"tipo":"Servicio Caligrafiado","monto":26,"descripcion":"0.47% de la UIT vigente"}]'::jsonb, 'S/. 26.00 (0.47% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Derecho de trámite de titulación aprobado","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Servicio Caligrafiado","monto":26,"descripcion":"0.47% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 26.00 (0.47% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '36', 'Caligrafiado de Título Profesional', 'BIEN_SERVICIO_PRODUCTIVO',
    'Proceso de Titulación', 'Servicios de Titulación', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Derecho de trámite de titulación aprobado","Pago en Tesorería"]'::jsonb, '[{"tipo":"Servicio Caligrafiado","monto":26,"descripcion":"0.47% de la UIT vigente"}]'::jsonb, 'S/. 26.00 (0.47% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 37: Formato de Título Profesional
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '37';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '37', 'Formato de Título Profesional', 'BIEN_SERVICIO_PRODUCTIVO', 'Proceso de Titulación', 'Materiales y Formatos',
      'Secretaría General / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Formato de Título Profesional',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Materiales y Formatos',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Emisión de comprobante"]'::jsonb, '[{"tipo":"Formato Oficial","monto":42,"descripcion":"0.76% de la UIT vigente"}]'::jsonb, 'S/. 42.00 (0.76% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Emisión de comprobante"]'::jsonb,
        tarifas = '[{"tipo":"Formato Oficial","monto":42,"descripcion":"0.76% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 42.00 (0.76% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '37', 'Formato de Título Profesional', 'BIEN_SERVICIO_PRODUCTIVO',
    'Proceso de Titulación', 'Materiales y Formatos', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Emisión de comprobante"]'::jsonb, '[{"tipo":"Formato Oficial","monto":42,"descripcion":"0.76% de la UIT vigente"}]'::jsonb, 'S/. 42.00 (0.76% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 38: Inscripción de Título DREP
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '38';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '38', 'Inscripción de Título DREP', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Proceso de Titulación', 'Registro Oficial',
      'Secretaría General / DRE Ucayali', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Inscripción de Título DREP',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Registro Oficial',
        dependencia = 'Secretaría General / DRE Ucayali',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Expediente completo de titulación","Pago en Tesorería"]'::jsonb, '[{"tipo":"Inscripción DREP","monto":120,"descripcion":"2.18% de la UIT vigente"}]'::jsonb, 'S/. 120.00 (2.18% UIT)', 'Ley 30512 y Directiva DRE Ucayali.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Expediente completo de titulación","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Inscripción DREP","monto":120,"descripcion":"2.18% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 120.00 (2.18% UIT)',
        base_legal = 'Ley 30512 y Directiva DRE Ucayali.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '38', 'Inscripción de Título DREP', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Proceso de Titulación', 'Registro Oficial', 'Secretaría General / DRE Ucayali', 'Dirección General',
    'Según TUPA', 1, '["Expediente completo de titulación","Pago en Tesorería"]'::jsonb, '[{"tipo":"Inscripción DREP","monto":120,"descripcion":"2.18% de la UIT vigente"}]'::jsonb, 'S/. 120.00 (2.18% UIT)',
    'Ley 30512 y Directiva DRE Ucayali.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 39: Medallas de Graduación
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '39';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '39', 'Medallas de Graduación', 'BIEN_SERVICIO_PRODUCTIVO', 'Proceso de Titulación', 'Materiales y Graduación',
      'Secretaría General / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Medallas de Graduación',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Materiales y Graduación',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Egresado expedito para colación","Pago en Tesorería"]'::jsonb, '[{"tipo":"Medalla Oficial","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb, 'S/. 100.00 (1.82% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Egresado expedito para colación","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Medalla Oficial","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 100.00 (1.82% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '39', 'Medallas de Graduación', 'BIEN_SERVICIO_PRODUCTIVO',
    'Proceso de Titulación', 'Materiales y Graduación', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Egresado expedito para colación","Pago en Tesorería"]'::jsonb, '[{"tipo":"Medalla Oficial","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb, 'S/. 100.00 (1.82% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 40: Protector de Título
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '40';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '40', 'Protector de Título', 'BIEN_SERVICIO_PRODUCTIVO', 'Proceso de Titulación', 'Materiales y Formatos',
      'Secretaría General / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Protector de Título',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Materiales y Formatos',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Emisión de comprobante"]'::jsonb, '[{"tipo":"Protector Acolchado","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb, 'S/. 100.00 (1.82% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Emisión de comprobante"]'::jsonb,
        tarifas = '[{"tipo":"Protector Acolchado","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 100.00 (1.82% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '40', 'Protector de Título', 'BIEN_SERVICIO_PRODUCTIVO',
    'Proceso de Titulación', 'Materiales y Formatos', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Emisión de comprobante"]'::jsonb, '[{"tipo":"Protector Acolchado","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb, 'S/. 100.00 (1.82% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 41: Ceremonia de Colación / Graduación
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '41';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '41', 'Ceremonia de Colación / Graduación', 'BIEN_SERVICIO_PRODUCTIVO', 'Proceso de Titulación', 'Actos Protocolares',
      'Secretaría General / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Ceremonia de Colación / Graduación',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Actos Protocolares',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Egresado expedito para graduación","Pago en Tesorería"]'::jsonb, '[{"tipo":"Derecho Ceremonia","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb, 'S/. 100.00 (1.82% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Egresado expedito para graduación","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Derecho Ceremonia","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 100.00 (1.82% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '41', 'Ceremonia de Colación / Graduación', 'BIEN_SERVICIO_PRODUCTIVO',
    'Proceso de Titulación', 'Actos Protocolares', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Egresado expedito para graduación","Pago en Tesorería"]'::jsonb, '[{"tipo":"Derecho Ceremonia","monto":100,"descripcion":"1.82% de la UIT vigente"}]'::jsonb, 'S/. 100.00 (1.82% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 42: Protector de Certificado Modular
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '42';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '42', 'Protector de Certificado Modular', 'BIEN_SERVICIO_PRODUCTIVO', 'Proceso de Titulación', 'Materiales y Formatos',
      'Secretaría General / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Protector de Certificado Modular',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Proceso de Titulación',
        sub_rubro = 'Materiales y Formatos',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería","Emisión de comprobante"]'::jsonb, '[{"tipo":"Protector Modular","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb, 'S/. 50.00 (0.91% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería","Emisión de comprobante"]'::jsonb,
        tarifas = '[{"tipo":"Protector Modular","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 50.00 (0.91% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '42', 'Protector de Certificado Modular', 'BIEN_SERVICIO_PRODUCTIVO',
    'Proceso de Titulación', 'Materiales y Formatos', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería","Emisión de comprobante"]'::jsonb, '[{"tipo":"Protector Modular","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb, 'S/. 50.00 (0.91% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 43: Modificación de Datos de Título Profesional
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '43';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '43', 'Modificación de Datos de Título Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Modificaciones y Registros',
      'Secretaría General / DRE Ucayali', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Modificación de Datos de Título Profesional',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Modificaciones y Registros',
        dependencia = 'Secretaría General / DRE Ucayali',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Documento sustentatorio oficial","Pago en Tesorería"]'::jsonb, '[{"tipo":"Modificación","monto":269,"descripcion":"4.89% de la UIT vigente"}]'::jsonb, 'S/. 269.00 (4.89% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Documento sustentatorio oficial","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Modificación","monto":269,"descripcion":"4.89% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 269.00 (4.89% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '43', 'Modificación de Datos de Título Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Modificaciones y Registros', 'Secretaría General / DRE Ucayali', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Documento sustentatorio oficial","Pago en Tesorería"]'::jsonb, '[{"tipo":"Modificación","monto":269,"descripcion":"4.89% de la UIT vigente"}]'::jsonb, 'S/. 269.00 (4.89% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 44: Duplicado de Título Profesional
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '44';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '44', 'Duplicado de Título Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Duplicados y Certificados',
      'Secretaría General / DRE Ucayali', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Duplicado de Título Profesional',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Duplicados y Certificados',
        dependencia = 'Secretaría General / DRE Ucayali',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Denuncia policial por pérdida/deterioro","Publicación en diario","Pago en Tesorería"]'::jsonb, '[{"tipo":"Duplicado","monto":309,"descripcion":"5.62% de la UIT vigente"}]'::jsonb, 'S/. 309.00 (5.62% UIT)', 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Denuncia policial por pérdida/deterioro","Publicación en diario","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Duplicado","monto":309,"descripcion":"5.62% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 309.00 (5.62% UIT)',
        base_legal = 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '44', 'Duplicado de Título Profesional', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Duplicados y Certificados', 'Secretaría General / DRE Ucayali', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Denuncia policial por pérdida/deterioro","Publicación en diario","Pago en Tesorería"]'::jsonb, '[{"tipo":"Duplicado","monto":309,"descripcion":"5.62% de la UIT vigente"}]'::jsonb, 'S/. 309.00 (5.62% UIT)',
    'Ley 30512 y R.V.M. 277-2019-MINEDU.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 45: Matrícula Regular
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '45';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '45', 'Matrícula Regular', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Admisión',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Matrícula Regular',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Admisión',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Ficha de matrícula debidamente llenada","Pago del derecho en Tesorería","Constancia de no adeudar"]'::jsonb, '[{"tipo":"Matrícula Semestral","monto":200,"descripcion":"3.64% de la UIT vigente"}]'::jsonb, 'S/. 200.00 (3.64% UIT)', 'Ley 30512 y Reglamento Institucional.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Ficha de matrícula debidamente llenada","Pago del derecho en Tesorería","Constancia de no adeudar"]'::jsonb,
        tarifas = '[{"tipo":"Matrícula Semestral","monto":200,"descripcion":"3.64% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 200.00 (3.64% UIT)',
        base_legal = 'Ley 30512 y Reglamento Institucional.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '45', 'Matrícula Regular', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Admisión', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Ficha de matrícula debidamente llenada","Pago del derecho en Tesorería","Constancia de no adeudar"]'::jsonb, '[{"tipo":"Matrícula Semestral","monto":200,"descripcion":"3.64% de la UIT vigente"}]'::jsonb, 'S/. 200.00 (3.64% UIT)',
    'Ley 30512 y Reglamento Institucional.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 46: Admisión 2026
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '46';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '46', 'Admisión 2026', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Admisión',
      'Comisión de Admisión / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Admisión 2026',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Admisión',
        dependencia = 'Comisión de Admisión / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Certificado de estudios secundarios","Partida de nacimiento","Copia DNI","Pago de derecho de examen"]'::jsonb, '[{"tipo":"Examen Ordinario","monto":250,"descripcion":"4.55% de la UIT vigente"}]'::jsonb, 'S/. 250.00 (4.55% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Certificado de estudios secundarios","Partida de nacimiento","Copia DNI","Pago de derecho de examen"]'::jsonb,
        tarifas = '[{"tipo":"Examen Ordinario","monto":250,"descripcion":"4.55% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 250.00 (4.55% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '46', 'Admisión 2026', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Admisión', 'Comisión de Admisión / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Certificado de estudios secundarios","Partida de nacimiento","Copia DNI","Pago de derecho de examen"]'::jsonb, '[{"tipo":"Examen Ordinario","monto":250,"descripcion":"4.55% de la UIT vigente"}]'::jsonb, 'S/. 250.00 (4.55% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 47: Guías del Postulante
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '47';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '47', 'Guías del Postulante', 'BIEN_SERVICIO_PRODUCTIVO', 'Otros Servicios Académicos', 'Materiales y Admisión',
      'Comisión de Admisión / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Guías del Postulante',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Materiales y Admisión',
        dependencia = 'Comisión de Admisión / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Pago en Tesorería"]'::jsonb, '[{"tipo":"Guía Impresa","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb, 'S/. 50.00 (0.91% UIT)', 'Reglamento de Admisión IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Guía Impresa","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 50.00 (0.91% UIT)',
        base_legal = 'Reglamento de Admisión IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '47', 'Guías del Postulante', 'BIEN_SERVICIO_PRODUCTIVO',
    'Otros Servicios Académicos', 'Materiales y Admisión', 'Comisión de Admisión / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Pago en Tesorería"]'::jsonb, '[{"tipo":"Guía Impresa","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb, 'S/. 50.00 (0.91% UIT)',
    'Reglamento de Admisión IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 48: Admisión Titulados
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '48';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '48', 'Admisión Titulados', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Admisión',
      'Comisión de Admisión / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Admisión Titulados',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Admisión',
        dependencia = 'Comisión de Admisión / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Copia legalizada de Título Profesional","Certificado de estudios superiores","Pago de derecho"]'::jsonb, '[{"tipo":"Modalidad Titulados","monto":500,"descripcion":"9.09% de la UIT vigente"}]'::jsonb, 'S/. 500.00 (9.09% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Copia legalizada de Título Profesional","Certificado de estudios superiores","Pago de derecho"]'::jsonb,
        tarifas = '[{"tipo":"Modalidad Titulados","monto":500,"descripcion":"9.09% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 500.00 (9.09% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '48', 'Admisión Titulados', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Admisión', 'Comisión de Admisión / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Copia legalizada de Título Profesional","Certificado de estudios superiores","Pago de derecho"]'::jsonb, '[{"tipo":"Modalidad Titulados","monto":500,"descripcion":"9.09% de la UIT vigente"}]'::jsonb, 'S/. 500.00 (9.09% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 49: Reincorporación de Estudios
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '49';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '49', 'Reincorporación de Estudios', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Admisión',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Reincorporación de Estudios',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Admisión',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Resolución de reserva o retiro","Pago en Tesorería"]'::jsonb, '[{"tipo":"Reincorporación","monto":300,"descripcion":"5.45% de la UIT vigente"}]'::jsonb, 'S/. 300.00 (5.45% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Resolución de reserva o retiro","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Reincorporación","monto":300,"descripcion":"5.45% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 300.00 (5.45% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '49', 'Reincorporación de Estudios', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Admisión', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Resolución de reserva o retiro","Pago en Tesorería"]'::jsonb, '[{"tipo":"Reincorporación","monto":300,"descripcion":"5.45% de la UIT vigente"}]'::jsonb, 'S/. 300.00 (5.45% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 50: Constancia de Egresado
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '50';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '50', 'Constancia de Egresado', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Constancias y Certificados',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 4
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Constancia de Egresado',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Constancias y Certificados',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 4
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Constancia de no adeudar","Comprobante de pago"]'::jsonb, '[{"tipo":"Constancia","monto":31,"descripcion":"0.56% de la UIT vigente"}]'::jsonb, 'S/. 31.00 (0.56% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 4
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Constancia de no adeudar","Comprobante de pago"]'::jsonb,
        tarifas = '[{"tipo":"Constancia","monto":31,"descripcion":"0.56% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 31.00 (0.56% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 4
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '50', 'Constancia de Egresado', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Constancias y Certificados', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Constancia de no adeudar","Comprobante de pago"]'::jsonb, '[{"tipo":"Constancia","monto":31,"descripcion":"0.56% de la UIT vigente"}]'::jsonb, 'S/. 31.00 (0.56% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 4
  );

  -- Concepto 51: Certificado de Bachillerato
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '51';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '51', 'Certificado de Bachillerato', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Constancias y Certificados',
      'Secretaría General / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Certificado de Bachillerato',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Constancias y Certificados',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Expediente de bachillerato expedito","Pago en Tesorería"]'::jsonb, '[{"tipo":"Certificado","monto":42,"descripcion":"0.76% de la UIT vigente"}]'::jsonb, 'S/. 42.00 (0.76% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Expediente de bachillerato expedito","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Certificado","monto":42,"descripcion":"0.76% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 42.00 (0.76% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '51', 'Certificado de Bachillerato', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Constancias y Certificados', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Expediente de bachillerato expedito","Pago en Tesorería"]'::jsonb, '[{"tipo":"Certificado","monto":42,"descripcion":"0.76% de la UIT vigente"}]'::jsonb, 'S/. 42.00 (0.76% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 52: Constancias de Estudios, Matrícula y No Adeudar
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '52';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '52', 'Constancias de Estudios, Matrícula y No Adeudar', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Constancias y Certificados',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Constancias de Estudios, Matrícula y No Adeudar',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Constancias y Certificados',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Comprobante de pago en Tesorería"]'::jsonb, '[{"tipo":"Constancia Simple","monto":23,"descripcion":"0.42% de la UIT vigente"}]'::jsonb, 'S/. 23.00 (0.42% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Comprobante de pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Constancia Simple","monto":23,"descripcion":"0.42% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 23.00 (0.42% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '52', 'Constancias de Estudios, Matrícula y No Adeudar', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Constancias y Certificados', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Comprobante de pago en Tesorería"]'::jsonb, '[{"tipo":"Constancia Simple","monto":23,"descripcion":"0.42% de la UIT vigente"}]'::jsonb, 'S/. 23.00 (0.42% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 53: Convalidación entre Planes de Estudios
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '53';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '53', 'Convalidación entre Planes de Estudios', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Convalidaciones',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Convalidación entre Planes de Estudios',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Convalidaciones',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Certificado de estudios","Sílabos visados","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad Didáctica","monto":46.5,"descripcion":"0.85% de la UIT vigente"}]'::jsonb, 'S/. 46.50 (0.85% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Certificado de estudios","Sílabos visados","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad Didáctica","monto":46.5,"descripcion":"0.85% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 46.50 (0.85% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '53', 'Convalidación entre Planes de Estudios', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Convalidaciones', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Certificado de estudios","Sílabos visados","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad Didáctica","monto":46.5,"descripcion":"0.85% de la UIT vigente"}]'::jsonb, 'S/. 46.50 (0.85% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 54: Convalidación por Unidades de Competencia
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '54';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '54', 'Convalidación por Unidades de Competencia', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Convalidaciones',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Convalidación por Unidades de Competencia',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Convalidaciones',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Certificado modular / constancia laboral","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad","monto":46.5,"descripcion":"0.85% de la UIT vigente"}]'::jsonb, 'S/. 46.50 (0.85% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Certificado modular / constancia laboral","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad","monto":46.5,"descripcion":"0.85% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 46.50 (0.85% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '54', 'Convalidación por Unidades de Competencia', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Convalidaciones', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Certificado modular / constancia laboral","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad","monto":46.5,"descripcion":"0.85% de la UIT vigente"}]'::jsonb, 'S/. 46.50 (0.85% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 55: Devolución de Expediente
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '55';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '55', 'Devolución de Expediente', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Trámites Generales',
      'Mesa de Partes / Secretaría Académica', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Devolución de Expediente',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Trámites Generales',
        dependencia = 'Mesa de Partes / Secretaría Académica',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Constancia de no adeudar","Pago en Tesorería"]'::jsonb, '[{"tipo":"Trámite","monto":21,"descripcion":"0.38% de la UIT vigente"}]'::jsonb, 'S/. 21.00 (0.38% UIT)', 'Ley 27444 del Procedimiento Administrativo General.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Constancia de no adeudar","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Trámite","monto":21,"descripcion":"0.38% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 21.00 (0.38% UIT)',
        base_legal = 'Ley 27444 del Procedimiento Administrativo General.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '55', 'Devolución de Expediente', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Trámites Generales', 'Mesa de Partes / Secretaría Académica', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Constancia de no adeudar","Pago en Tesorería"]'::jsonb, '[{"tipo":"Trámite","monto":21,"descripcion":"0.38% de la UIT vigente"}]'::jsonb, 'S/. 21.00 (0.38% UIT)',
    'Ley 27444 del Procedimiento Administrativo General.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 56: Evaluación Extraordinaria A
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '56';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '56', 'Evaluación Extraordinaria A', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Evaluaciones Académicas',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Evaluación Extraordinaria A',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Evaluaciones Académicas',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Autorización académica","Pago en Tesorería"]'::jsonb, '[{"tipo":"Evaluación A","monto":93,"descripcion":"1.69% de la UIT vigente"}]'::jsonb, 'S/. 93.00 (1.69% UIT)', 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Autorización académica","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Evaluación A","monto":93,"descripcion":"1.69% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 93.00 (1.69% UIT)',
        base_legal = 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '56', 'Evaluación Extraordinaria A', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Evaluaciones Académicas', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Autorización académica","Pago en Tesorería"]'::jsonb, '[{"tipo":"Evaluación A","monto":93,"descripcion":"1.69% de la UIT vigente"}]'::jsonb, 'S/. 93.00 (1.69% UIT)',
    'Ley 30512 y R.V.M. 277-2019-MINEDU.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 57: Evaluación Extraordinaria RM 069
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '57';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '57', 'Evaluación Extraordinaria RM 069', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Evaluaciones Académicas',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Evaluación Extraordinaria RM 069',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Evaluaciones Académicas',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Cumplir requisitos RM 069","Pago en Tesorería"]'::jsonb, '[{"tipo":"Evaluación RM 069","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb, 'S/. 70.00 (1.27% UIT)', 'Resolución Ministerial N.° 069-2015-MINEDU.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Cumplir requisitos RM 069","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Evaluación RM 069","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 70.00 (1.27% UIT)',
        base_legal = 'Resolución Ministerial N.° 069-2015-MINEDU.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '57', 'Evaluación Extraordinaria RM 069', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Evaluaciones Académicas', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Cumplir requisitos RM 069","Pago en Tesorería"]'::jsonb, '[{"tipo":"Evaluación RM 069","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb, 'S/. 70.00 (1.27% UIT)',
    'Resolución Ministerial N.° 069-2015-MINEDU.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 58: Examen de Recuperación
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '58';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '58', 'Examen de Recuperación', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Evaluaciones Académicas',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Examen de Recuperación',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Evaluaciones Académicas',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Boleta de notas","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad Didáctica","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb, 'S/. 70.00 (1.27% UIT)', 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Boleta de notas","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad Didáctica","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 70.00 (1.27% UIT)',
        base_legal = 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '58', 'Examen de Recuperación', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Evaluaciones Académicas', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Boleta de notas","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad Didáctica","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb, 'S/. 70.00 (1.27% UIT)',
    'Ley 30512 y R.V.M. 277-2019-MINEDU.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 59: Examen de Cargo
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '59';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '59', 'Examen de Cargo', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Evaluaciones Académicas',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Examen de Cargo',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Evaluaciones Académicas',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Boleta de notas","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad a Cargo","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb, 'S/. 70.00 (1.27% UIT)', 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Boleta de notas","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad a Cargo","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 70.00 (1.27% UIT)',
        base_legal = 'Ley 30512 y R.V.M. 277-2019-MINEDU.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '59', 'Examen de Cargo', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Evaluaciones Académicas', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Boleta de notas","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad a Cargo","monto":70,"descripcion":"1.27% de la UIT vigente"}]'::jsonb, 'S/. 70.00 (1.27% UIT)',
    'Ley 30512 y R.V.M. 277-2019-MINEDU.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 60: Repitencia de Unidad Didáctica
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '60';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '60', 'Repitencia de Unidad Didáctica', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Evaluaciones',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Repitencia de Unidad Didáctica',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Evaluaciones',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Ficha de matrícula","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad","monto":86,"descripcion":"1.56% de la UIT vigente"}]'::jsonb, 'S/. 86.00 (1.56% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Ficha de matrícula","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Unidad","monto":86,"descripcion":"1.56% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 86.00 (1.56% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '60', 'Repitencia de Unidad Didáctica', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Evaluaciones', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Ficha de matrícula","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Unidad","monto":86,"descripcion":"1.56% de la UIT vigente"}]'::jsonb, 'S/. 86.00 (1.56% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 61: Repitencia de Semestre
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '61';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '61', 'Repitencia de Semestre', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Evaluaciones',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Repitencia de Semestre',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Evaluaciones',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Ficha de matrícula","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Semestre","monto":80,"descripcion":"1.45% de la UIT vigente"}]'::jsonb, 'S/. 80.00 (1.45% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Ficha de matrícula","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Semestre","monto":80,"descripcion":"1.45% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 80.00 (1.45% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '61', 'Repitencia de Semestre', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Evaluaciones', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Ficha de matrícula","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Semestre","monto":80,"descripcion":"1.45% de la UIT vigente"}]'::jsonb, 'S/. 80.00 (1.45% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 62: Reserva de Matrícula
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '62';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '62', 'Reserva de Matrícula', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Admisión',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Reserva de Matrícula',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Admisión',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Constancia de matrícula previa","Pago en Tesorería"]'::jsonb, '[{"tipo":"Reserva","monto":66,"descripcion":"1.20% de la UIT vigente"}]'::jsonb, 'S/. 66.00 (1.20% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Constancia de matrícula previa","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Reserva","monto":66,"descripcion":"1.20% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 66.00 (1.20% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '62', 'Reserva de Matrícula', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Admisión', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Constancia de matrícula previa","Pago en Tesorería"]'::jsonb, '[{"tipo":"Reserva","monto":66,"descripcion":"1.20% de la UIT vigente"}]'::jsonb, 'S/. 66.00 (1.20% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 63: Licencia de Estudios
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '63';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '63', 'Licencia de Estudios', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Matrícula y Admisión',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Licencia de Estudios',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Matrícula y Admisión',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Documentos justificatorios","Pago en Tesorería"]'::jsonb, '[{"tipo":"Licencia","monto":66,"descripcion":"1.20% de la UIT vigente"}]'::jsonb, 'S/. 66.00 (1.20% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Documentos justificatorios","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Licencia","monto":66,"descripcion":"1.20% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 66.00 (1.20% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '63', 'Licencia de Estudios', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Matrícula y Admisión', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Documentos justificatorios","Pago en Tesorería"]'::jsonb, '[{"tipo":"Licencia","monto":66,"descripcion":"1.20% de la UIT vigente"}]'::jsonb, 'S/. 66.00 (1.20% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 64: Traslado Interno
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '64';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '64', 'Traslado Interno', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Traslados',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Traslado Interno',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Traslados',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Certificado de estudios","Constancia de vacante","Pago en Tesorería"]'::jsonb, '[{"tipo":"Traslado","monto":309,"descripcion":"5.62% de la UIT vigente"}]'::jsonb, 'S/. 309.00 (5.62% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Certificado de estudios","Constancia de vacante","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Traslado","monto":309,"descripcion":"5.62% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 309.00 (5.62% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '64', 'Traslado Interno', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Traslados', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Certificado de estudios","Constancia de vacante","Pago en Tesorería"]'::jsonb, '[{"tipo":"Traslado","monto":309,"descripcion":"5.62% de la UIT vigente"}]'::jsonb, 'S/. 309.00 (5.62% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 65: Traslado Externo
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '65';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '65', 'Traslado Externo', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Traslados',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Traslado Externo',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Traslados',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Certificado de estudios original de institución de origen","Constancia de vacante","Pago en Tesorería"]'::jsonb, '[{"tipo":"Traslado","monto":412,"descripcion":"7.49% de la UIT vigente"}]'::jsonb, 'S/. 412.00 (7.49% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Certificado de estudios original de institución de origen","Constancia de vacante","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Traslado","monto":412,"descripcion":"7.49% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 412.00 (7.49% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '65', 'Traslado Externo', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Traslados', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Certificado de estudios original de institución de origen","Constancia de vacante","Pago en Tesorería"]'::jsonb, '[{"tipo":"Traslado","monto":412,"descripcion":"7.49% de la UIT vigente"}]'::jsonb, 'S/. 412.00 (7.49% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 66: Demora Devolución Libro Biblioteca
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '66';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '66', 'Demora Devolución Libro Biblioteca', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Biblioteca y Penalidades',
      'Biblioteca / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Demora Devolución Libro Biblioteca',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Biblioteca y Penalidades',
        dependencia = 'Biblioteca / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Comprobante de préstamo","Pago de penalidad en Tesorería"]'::jsonb, '[{"tipo":"Penalidad","monto":10,"descripcion":"0.18% de la UIT vigente"}]'::jsonb, 'S/. 10.00 (0.18% UIT)', 'Reglamento de Biblioteca IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Comprobante de préstamo","Pago de penalidad en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Penalidad","monto":10,"descripcion":"0.18% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 10.00 (0.18% UIT)',
        base_legal = 'Reglamento de Biblioteca IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '66', 'Demora Devolución Libro Biblioteca', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Biblioteca y Penalidades', 'Biblioteca / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Comprobante de préstamo","Pago de penalidad en Tesorería"]'::jsonb, '[{"tipo":"Penalidad","monto":10,"descripcion":"0.18% de la UIT vigente"}]'::jsonb, 'S/. 10.00 (0.18% UIT)',
    'Reglamento de Biblioteca IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 67: Acceso a la Información Pública
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '67';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '67', 'Acceso a la Información Pública', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Trámites Generales',
      'Mesa de Partes / Secretaría General', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Acceso a la Información Pública',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Trámites Generales',
        dependencia = 'Mesa de Partes / Secretaría General',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Formulario de acceso a la información / Solicitud","Pago por costo de reproducción en Tesorería"]'::jsonb, '[{"tipo":"Costo Reproducción","monto":10.5,"descripcion":"0.19% de la UIT vigente"}]'::jsonb, 'S/. 10.50 (0.19% UIT)', 'Ley 27806 de Transparencia y Acceso a la Información Pública.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Formulario de acceso a la información / Solicitud","Pago por costo de reproducción en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Costo Reproducción","monto":10.5,"descripcion":"0.19% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 10.50 (0.19% UIT)',
        base_legal = 'Ley 27806 de Transparencia y Acceso a la Información Pública.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '67', 'Acceso a la Información Pública', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Trámites Generales', 'Mesa de Partes / Secretaría General', 'Dirección General',
    'Según TUPA', 1, '["Formulario de acceso a la información / Solicitud","Pago por costo de reproducción en Tesorería"]'::jsonb, '[{"tipo":"Costo Reproducción","monto":10.5,"descripcion":"0.19% de la UIT vigente"}]'::jsonb, 'S/. 10.50 (0.19% UIT)',
    'Ley 27806 de Transparencia y Acceso a la Información Pública.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 68: Búsqueda y Duplicados de Boletas / Síllabus
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '68';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '68', 'Búsqueda y Duplicados de Boletas / Síllabus', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Trámites Generales',
      'Secretaría Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Búsqueda y Duplicados de Boletas / Síllabus',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Trámites Generales',
        dependencia = 'Secretaría Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Pago en Tesorería"]'::jsonb, '[{"tipo":"Búsqueda","monto":10.5,"descripcion":"0.19% de la UIT vigente"}]'::jsonb, 'S/. 10.50 (0.19% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Búsqueda","monto":10.5,"descripcion":"0.19% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 10.50 (0.19% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '68', 'Búsqueda y Duplicados de Boletas / Síllabus', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Trámites Generales', 'Secretaría Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Pago en Tesorería"]'::jsonb, '[{"tipo":"Búsqueda","monto":10.5,"descripcion":"0.19% de la UIT vigente"}]'::jsonb, 'S/. 10.50 (0.19% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 69: Titulación para Egresados de Otros Institutos
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '69';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '69', 'Titulación para Egresados de Otros Institutos', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Proceso de Titulación',
      'Secretaría General / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Titulación para Egresados de Otros Institutos',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Proceso de Titulación',
        dependencia = 'Secretaría General / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Certificado de estudios original","Constancia de prácticas","Autorización DREP","Pago en Tesorería"]'::jsonb, '[{"tipo":"Titulación Externa","monto":515,"descripcion":"9.36% de la UIT vigente"}]'::jsonb, 'S/. 515.00 (9.36% UIT)', 'Ley 30512 y Directiva DRE Ucayali.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Certificado de estudios original","Constancia de prácticas","Autorización DREP","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Titulación Externa","monto":515,"descripcion":"9.36% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 515.00 (9.36% UIT)',
        base_legal = 'Ley 30512 y Directiva DRE Ucayali.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '69', 'Titulación para Egresados de Otros Institutos', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Proceso de Titulación', 'Secretaría General / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Certificado de estudios original","Constancia de prácticas","Autorización DREP","Pago en Tesorería"]'::jsonb, '[{"tipo":"Titulación Externa","monto":515,"descripcion":"9.36% de la UIT vigente"}]'::jsonb, 'S/. 515.00 (9.36% UIT)',
    'Ley 30512 y Directiva DRE Ucayali.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 70: Subsanación con Jurado
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '70';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '70', 'Subsanación con Jurado', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Evaluaciones Académicas',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Subsanación con Jurado',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Evaluaciones Académicas',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Autorización de Unidad Académica","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Asignatura","monto":33,"descripcion":"0.60% de la UIT vigente"}]'::jsonb, 'S/. 33.00 (0.60% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Autorización de Unidad Académica","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Asignatura","monto":33,"descripcion":"0.60% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 33.00 (0.60% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '70', 'Subsanación con Jurado', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Evaluaciones Académicas', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Autorización de Unidad Académica","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Asignatura","monto":33,"descripcion":"0.60% de la UIT vigente"}]'::jsonb, 'S/. 33.00 (0.60% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 71: Suficiencia Académica
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '71';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '71', 'Suficiencia Académica', 'PROCEDIMIENTO_ADMINISTRATIVO', 'Otros Servicios Académicos', 'Evaluaciones Académicas',
      'Unidad Académica / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Suficiencia Académica',
        tipo_catalogo = 'PROCEDIMIENTO_ADMINISTRATIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Evaluaciones Académicas',
        dependencia = 'Unidad Académica / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud FUT","Autorización de Unidad Académica","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Asignatura","monto":105,"descripcion":"1.91% de la UIT vigente"}]'::jsonb, 'S/. 105.00 (1.91% UIT)', 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud FUT","Autorización de Unidad Académica","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Por Asignatura","monto":105,"descripcion":"1.91% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 105.00 (1.91% UIT)',
        base_legal = 'Ley 30512 de Institutos y Escuelas de Educación Superior.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '71', 'Suficiencia Académica', 'PROCEDIMIENTO_ADMINISTRATIVO',
    'Otros Servicios Académicos', 'Evaluaciones Académicas', 'Unidad Académica / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud FUT","Autorización de Unidad Académica","Pago en Tesorería"]'::jsonb, '[{"tipo":"Por Asignatura","monto":105,"descripcion":"1.91% de la UIT vigente"}]'::jsonb, 'S/. 105.00 (1.91% UIT)',
    'Ley 30512 de Institutos y Escuelas de Educación Superior.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

  -- Concepto 72: Carnets, Insignia y Distintivos
  SELECT catalogo_id INTO v_cat_id
  FROM sigd_doc.catalogo_institucional
  WHERE codigo = '72';

  IF v_cat_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional (
      codigo, nombre, tipo_catalogo, rubro, sub_rubro, dependencia, autoridad, vigente, pagina_origen
    ) VALUES (
      '72', 'Carnets, Insignia y Distintivos', 'BIEN_SERVICIO_PRODUCTIVO', 'Otros Servicios Académicos', 'Materiales y Distintivos',
      'Unidad Administrativa / Tesorería', 'Dirección General', true, 5
    ) RETURNING catalogo_id INTO v_cat_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional
    SET nombre = 'Carnets, Insignia y Distintivos',
        tipo_catalogo = 'BIEN_SERVICIO_PRODUCTIVO',
        rubro = 'Otros Servicios Académicos',
        sub_rubro = 'Materiales y Distintivos',
        dependencia = 'Unidad Administrativa / Tesorería',
        autoridad = 'Dirección General',
        vigente = true,
        pagina_origen = 5
    WHERE catalogo_id = v_cat_id;
  END IF;

  -- Crear o actualizar versión 1 técnica oficial
  SELECT version_id INTO v_ver_id
  FROM sigd_doc.catalogo_institucional_version
  WHERE catalogo_id = v_cat_id AND numero_version = 1;

  IF v_ver_id IS NULL THEN
    INSERT INTO sigd_doc.catalogo_institucional_version (
      catalogo_id, numero_version, requisitos, tarifas, monto_texto, base_legal, fuente,
      motivo, vigente_desde, pagina_origen
    ) VALUES (
      v_cat_id, 1, '["Solicitud / Registro de estudiante","Pago en Tesorería"]'::jsonb, '[{"tipo":"Paquete Distintivos","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb, 'S/. 50.00 (0.91% UIT)', 'Reglamento Institucional IESTP Suiza.',
      'TUPAOFICAL-SUIZA.pdf', 'Aprobación oficial TUPA 2026', '2026-01-01', 5
    ) RETURNING version_id INTO v_ver_id;
  ELSE
    UPDATE sigd_doc.catalogo_institucional_version
    SET requisitos = '["Solicitud / Registro de estudiante","Pago en Tesorería"]'::jsonb,
        tarifas = '[{"tipo":"Paquete Distintivos","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb,
        monto_texto = 'S/. 50.00 (0.91% UIT)',
        base_legal = 'Reglamento Institucional IESTP Suiza.',
        fuente = 'TUPAOFICAL-SUIZA.pdf',
        pagina_origen = 5
    WHERE version_id = v_ver_id;
  END IF;

  -- Asociar version_publicada_id en catalogo_institucional
  UPDATE sigd_doc.catalogo_institucional
  SET version_publicada_id = v_ver_id
  WHERE catalogo_id = v_cat_id;

  -- Insertar snapshot inmutable en catalogo_publicacion_item
  INSERT INTO sigd_doc.catalogo_publicacion_item (
    publicacion_id, catalogo_id, version_id, codigo, nombre, tipo_catalogo,
    rubro, sub_rubro, dependencia, autoridad, plazo, numero_version_concepto,
    requisitos, tarifas, monto_texto, base_legal, fuente, estado_en_catalogo,
    pagina_origen
  ) VALUES (
    v_pub_id, v_cat_id, v_ver_id, '72', 'Carnets, Insignia y Distintivos', 'BIEN_SERVICIO_PRODUCTIVO',
    'Otros Servicios Académicos', 'Materiales y Distintivos', 'Unidad Administrativa / Tesorería', 'Dirección General',
    'Según TUPA', 1, '["Solicitud / Registro de estudiante","Pago en Tesorería"]'::jsonb, '[{"tipo":"Paquete Distintivos","monto":50,"descripcion":"0.91% de la UIT vigente"}]'::jsonb, 'S/. 50.00 (0.91% UIT)',
    'Reglamento Institucional IESTP Suiza.', 'TUPAOFICAL-SUIZA.pdf', 'ACTIVO', 5
  );

END $$;

-- 7. Inactivar conceptos residuales que no pertenezcan a los 72 oficiales
UPDATE sigd_doc.catalogo_institucional
SET vigente = false
WHERE codigo NOT IN ('01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47', '48', '49', '50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63', '64', '65', '66', '67', '68', '69', '70', '71', '72');

-- 8. Reactivar todos los triggers de protección
ALTER TABLE sigd_doc.catalogo_institucional ENABLE TRIGGER ALL;
ALTER TABLE sigd_doc.catalogo_institucional_version ENABLE TRIGGER ALL;
ALTER TABLE sigd_doc.catalogo_publicacion ENABLE TRIGGER ALL;
ALTER TABLE sigd_doc.catalogo_publicacion_item ENABLE TRIGGER ALL;

-- 9. Registro de auditoría institucional
INSERT INTO sigd_doc.catalogo_institucional_auditoria (
  operacion, motivo, datos_despues
) VALUES (
  'PUBLICAR_CATALOGO_COMPLETO',
  'Unificación arquitectónica oficial TUPA 2026: 72 conceptos conciliados con TUPAOFICAL-SUIZA.pdf',
  jsonb_build_object('total_conceptos', 72, 'resolucion', 'R.D. N.° 048-2026-IESTP-SUIZA')
);
