-- =============================================================================
-- Bandeja de Trabajo Diario (ENT-M03-01): proyección operativa sobre PostgreSQL.
--
-- La bandeja necesita campos que el esquema aplicado aún no persistía:
-- prioridad LPAG, clasificación CCD, área de origen y palabras clave. Además,
-- el catálogo CCD del endpoint RutaDoc era un literal de código (`DEMO-01`).
-- Esta migración sólo AÑADE objetos: no modifica ni sustituye tablas existentes,
-- por lo que los demás módulos (consulta pública, trazabilidad, reportes)
-- siguen funcionando exactamente igual.
--
-- Los seis expedientes se siembran con fechas RELATIVAS a now() para que el
-- semáforo SLA siga siendo demostrativo con el paso del tiempo.
-- =============================================================================

ALTER TABLE sigd_tra.expediente
    ADD COLUMN IF NOT EXISTS prioridad           VARCHAR(20)  NOT NULL DEFAULT 'NORMAL',
    ADD COLUMN IF NOT EXISTS serie_ccd_codigo    VARCHAR(30)  NULL,
    ADD COLUMN IF NOT EXISTS serie_ccd_nombre    VARCHAR(160) NULL,
    ADD COLUMN IF NOT EXISTS seccion_ccd_nombre  VARCHAR(160) NULL,
    ADD COLUMN IF NOT EXISTS subserie_ccd_nombre VARCHAR(160) NULL,
    ADD COLUMN IF NOT EXISTS subserie_ccd_codigo VARCHAR(30)  NULL,
    ADD COLUMN IF NOT EXISTS area_origen_id      UUID         NULL
        REFERENCES sigd_org.area (area_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS palabras_clave      JSONB        NOT NULL DEFAULT '[]'::jsonb;

DO $bandeja$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_tra_expediente_prioridad') THEN
        ALTER TABLE sigd_tra.expediente
            ADD CONSTRAINT chk_tra_expediente_prioridad
            CHECK (prioridad IN ('NORMAL', 'URGENTE', 'MUY_URGENTE'));
    END IF;
END
$bandeja$;

CREATE TABLE IF NOT EXISTS sigd_doc.serie_documental_ccd (
    codigo          VARCHAR(30)  PRIMARY KEY,
    nombre          VARCHAR(160) NOT NULL,
    seccion_codigo  VARCHAR(30)  NOT NULL,
    seccion_nombre  VARCHAR(160) NOT NULL,
    fondo_codigo    VARCHAR(20)  NOT NULL DEFAULT 'IESTP_SUIZA',
    activo          BOOLEAN      NOT NULL DEFAULT TRUE
);

INSERT INTO sigd_doc.serie_documental_ccd
    (codigo, nombre, seccion_codigo, seccion_nombre)
VALUES
    ('CCD-SA-TIT', 'Expedientes de Titulación Profesional', 'SA', 'Secretaría Académica'),
    ('CCD-SA-ACTA', 'Actas de Evaluación y Certificados', 'SA', 'Secretaría Académica'),
    ('CCD-SA-MAT', 'Matrícula y Actas', 'SA', 'Secretaría Académica'),
    ('CCD-SA-CON', 'Convalidaciones', 'SA', 'Secretaría Académica'),
    ('CCD-DG-RES', 'Resoluciones Directorales', 'DG', 'Dirección General'),
    ('CCD-UA-PPP', 'Prácticas Pre-Profesionales', 'UA', 'Unidad Académica')
ON CONFLICT (codigo) DO NOTHING;

-- Solicitantes de demostración (IDs deterministas e idempotentes).
INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento) VALUES
    ('c0000000-0000-0000-0000-000000000001', 'NATURAL', '47891234'),
    ('c0000000-0000-0000-0000-000000000002', 'NATURAL', '74125896'),
    ('c0000000-0000-0000-0000-000000000003', 'NATURAL', '45123687'),
    ('c0000000-0000-0000-0000-000000000004', 'NATURAL', '70112233'),
    ('c0000000-0000-0000-0000-000000000005', 'NATURAL', '72233445'),
    ('c0000000-0000-0000-0000-000000000006', 'NATURAL', '71223344')
ON CONFLICT DO NOTHING;

INSERT INTO sigd_auth.persona_natural
    (id_persona, nombres, apellidos, nombre_completo, correo, telefono)
VALUES
    ('c0000000-0000-0000-0000-000000000001', 'Juan', 'Pérez Ríos', 'Juan Pérez Ríos', 'juan.perez@example.com', '961234567'),
    ('c0000000-0000-0000-0000-000000000002', 'Ana', 'Ramos Tello', 'Ana Ramos Tello', 'ana.ramos@example.com', '967894561'),
    ('c0000000-0000-0000-0000-000000000003', 'Carlos', 'Ruiz Panduro', 'Carlos Ruiz Panduro', 'carlos.ruiz@example.com', '965321478'),
    ('c0000000-0000-0000-0000-000000000004', 'María', 'Torres Vela', 'María Torres Vela', 'maria.torres@example.com', '969112233'),
    ('c0000000-0000-0000-0000-000000000005', 'Luis', 'Sánchez Reátegui', 'Luis Sánchez Reátegui', 'luis.sanchez@example.com', '962233445'),
    ('c0000000-0000-0000-0000-000000000006', 'Rosa', 'Flores Nunta', 'Rosa Flores Nunta', 'rosa.flores@example.com', '968223344')
ON CONFLICT (id_persona) DO NOTHING;

-- Seis expedientes, uno por pestaña de la FSM de la bandeja.
INSERT INTO sigd_tra.expediente
    (expediente_id, codigo_expediente, numero, dni_solicitante, tipo_documental_id,
     solicitante_id, area_destino_id, area_origen_id, estado, fecha_radicacion,
     fecha_limite, asunto, nombre_solicitante, correo_notificacion, canal_recepcion,
     total_folios, prioridad, serie_ccd_codigo, serie_ccd_nombre, seccion_ccd_nombre,
     subserie_ccd_nombre, subserie_ccd_codigo, palabras_clave)
VALUES
    ('a0000000-0000-0000-0000-000000000101', 'EXP-2026-000104', 'EXP-2026-000104', '47891234',
     '10000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001',
     '40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002',
     'REGISTRADO', now() - interval '10 days', now() + interval '20 days',
     'Solicitud de Certificado Oficial de Estudios', 'Juan Pérez Ríos', 'juan.perez@example.com',
     'MESA_VIRTUAL', 3, 'NORMAL', 'CCD-SA-MAT', 'Matrícula y Actas', 'Secretaría Académica',
     'Certificados de Estudios', 'CCD-SA-MAT-CE', '["certificado","estudios"]'),
    ('a0000000-0000-0000-0000-000000000102', 'EXP-2026-000089', 'EXP-2026-000089', '74125896',
     '10000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000002',
     '40000000-0000-0000-0000-000000000007', '40000000-0000-0000-0000-000000000004',
     'REGISTRADO', now() - interval '8 days', now() + interval '1 day',
     'Proyecto de Resolución de Prácticas Pre-Profesionales', 'Ana Ramos Tello', 'ana.ramos@example.com',
     'MESA_PRESENCIAL', 12, 'URGENTE', 'CCD-UA-PPP', 'Prácticas Pre-Profesionales', 'Unidad Académica',
     'Informes de Prácticas', 'CCD-UA-PPP-INF', '["prácticas pre-profesionales"]'),
    ('a0000000-0000-0000-0000-000000000103', 'EXP-2026-000041', 'EXP-2026-000041', '45123687',
     '10000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000003',
     '00000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002',
     'REGISTRADO', now() - interval '20 days', now() - interval '2 days',
     'Informe Técnico de Convalidación de Cursos', 'Carlos Ruiz Panduro', 'carlos.ruiz@example.com',
     'MESA_PRESENCIAL', 8, 'MUY_URGENTE', 'CCD-SA-CON', 'Convalidaciones', 'Secretaría Académica',
     'Informes Técnicos de Convalidación', 'CCD-SA-CON-INF', '["convalidación"]'),
    ('a0000000-0000-0000-0000-000000000104', 'EXP-2026-000132', 'EXP-2026-000132', '70112233',
     '10000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000004',
     '00000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-000000000002',
     'REGISTRADO', now() - interval '12 days', now() + interval '15 days',
     'Derivación de Expediente de Titulación a Dirección General', 'María Torres Vela', 'maria.torres@example.com',
     'MESA_PRESENCIAL', 15, 'NORMAL', 'CCD-SA-TIT', 'Expedientes de Titulación Profesional',
     'Secretaría Académica', 'Expedientes de Titulación', 'CCD-SA-TIT-EXP', '["titulación"]'),
    ('a0000000-0000-0000-0000-000000000105', 'EXP-2026-000075', 'EXP-2026-000075', '72233445',
     '10000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000005',
     '40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002',
     'REGISTRADO', now() - interval '25 days', now() + interval '5 days',
     'Notificación de Resolución de Reconocimiento de Créditos', 'Luis Sánchez Reátegui',
     'luis.sanchez@example.com', 'MESA_VIRTUAL', 6, 'NORMAL', 'CCD-SA-MAT', 'Matrícula y Actas',
     'Secretaría Académica', 'Reconocimiento de Créditos', 'CCD-SA-MAT-RC',
     '["reconocimiento de créditos"]'),
    ('a0000000-0000-0000-0000-000000000106', 'EXP-2026-000010', 'EXP-2026-000010', '71223344',
     '10000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000006',
     '40000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000002',
     'REGISTRADO', now() - interval '60 days', now() - interval '30 days',
     'Expediente de Matrícula 2026-II Archivado', 'Rosa Flores Nunta', 'rosa.flores@example.com',
     'MESA_VIRTUAL', 4, 'NORMAL', 'CCD-SA-MAT', 'Matrícula y Actas', 'Secretaría Académica',
     'Expedientes de Matrícula', 'CCD-SA-MAT-EXP', '["matrícula"]')
ON CONFLICT (codigo_expediente) DO NOTHING;

-- Proyección RutaDoc: los diez estados canónicos se reducen a las seis pestañas
-- de la bandeja en el mapper del servicio (sin tocar la FSM existente).
INSERT INTO sigd_rut.estado_actual_expediente
    (expediente_id, secuencia, estado_nuevo, evento, area_actual_id,
     id_movimiento, fecha_hora, usuario_operador_id)
VALUES
    ('a0000000-0000-0000-0000-000000000101', 1, 'REGISTRADO', 'RECEPCION',
     '40000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000101',
     now() - interval '10 days', '00000000-0000-0000-0000-000000000001'),
    ('a0000000-0000-0000-0000-000000000102', 1, 'EN_REVISION', 'INICIAR_REVISION',
     '40000000-0000-0000-0000-000000000007', 'd0000000-0000-0000-0000-000000000102',
     now() - interval '6 days', '70000000-0000-0000-0000-000000000004'),
    ('a0000000-0000-0000-0000-000000000103', 1, 'OBSERVADO', 'OBSERVACION',
     '00000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000103',
     now() - interval '5 days', '70000000-0000-0000-0000-000000000004'),
    ('a0000000-0000-0000-0000-000000000104', 1, 'DERIVADO', 'DERIVACION',
     '00000000-0000-0000-0000-000000000001', 'd0000000-0000-0000-0000-000000000104',
     now() - interval '2 days', '22222222-2222-2222-2222-222222222004'),
    ('a0000000-0000-0000-0000-000000000105', 1, 'RESUELTO', 'FIRMA',
     '40000000-0000-0000-0000-000000000002', 'd0000000-0000-0000-0000-000000000105',
     now() - interval '3 days', '22222222-2222-2222-2222-222222222002'),
    ('a0000000-0000-0000-0000-000000000106', 1, 'ARCHIVADO', 'CIERRE',
     '40000000-0000-0000-0000-000000000006', 'd0000000-0000-0000-0000-000000000106',
     now() - interval '30 days', '70000000-0000-0000-0000-000000000001')
ON CONFLICT (expediente_id) DO NOTHING;
