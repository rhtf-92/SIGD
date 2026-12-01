-- =============================================================================
-- Migración 57 · Requisitos Documentales PDF Normativos (TUPA 2026 + D.S. 010-2017)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)
-- -----------------------------------------------------------------------------
-- Objetivo:
--   Incorpora los requisitos documentales (PDF) exigibles al administrado en
--   los procedimientos del TUPA 2026 conforme al documento oficial tupac.pdf,
--   al Cap. VIII (Arts. 37-47) y Título VI (Arts. 88-94) del D.S. N.° 010-2017-MINEDU,
--   a la Ley N.° 30512 (Arts. 14-20 y 40) y al Anexo V (MPA) de la RVM N.° 103-2022-MINEDU.
--
-- Invariantes preservadas:
--   - NO altera genera_expediente de los 18 procedimientos radicables.
--   - Preserva p1-fila-06 (Certificado de Inglés), p4-fila-02 (Constancia de No Adeudar),
--     p4-fila-06 (Certificado de Estudios Superiores) y p5-fila-06 (Constancia de Egresado)
--     como trámites 100% digitales simplificados (verificación interna en actas + pago).
--   - Preserva el requisito DOCUMENTAL existente de p5-fila-21 (Traslado Externo).
-- =============================================================================

BEGIN;

DO $$
DECLARE
    v_id_version UUID;
    v_anexo_fut_id UUID;
BEGIN
    SELECT id_version INTO v_id_version
      FROM sigd_doc.tupa_version
     WHERE codigo = 'TUPA-2026'
     LIMIT 1;

    IF v_id_version IS NULL THEN
        RETURN;
    END IF;

    SELECT id_anexo INTO v_anexo_fut_id
      FROM sigd_doc.tupa_anexo
     WHERE codigo = 'FUT_OFICIAL_2026'
     LIMIT 1;

    -- Eliminar filas redundantes de "Solicitud en FUT" insertadas previamente por versiones preliminares,
    -- dado que el FUT Digital se genera automáticamente como Folio 1 a partir de los Pasos 1 y 2 de Mesa de Partes.
    DELETE FROM sigd_doc.tupa_requisito_documental
     WHERE codigo IN (
         'REQ-MOD-01', 'REQ-TIT-01', 'REQ-VIS-01', 'REQ-RECT-01',
         'REQ-BACH-01', 'REQ-CONV-01', 'REQ-COMP-01', 'REQ-DEV-01',
         'REQ-RES-01', 'REQ-LIC-01', 'REQ-TRI-01', 'REQ-TRE-01', 'REQ-TITO-01'
     );

    -- Insertar únicamente los requisitos documentales probatorios (PDF) adicionales al FUT Digital automático
    WITH nuevos_requisitos (codigo_ref, codigo_req, nombre, descripcion, obligatorio, orden_req) AS (
        VALUES
        -- 1. p1-fila-05: Certificado Modular (Art. 14.2, 35 y 37 D.S. 010-2017)
        ('p1-fila-05', 'REQ-MOD-02', 'Constancia o Informe de aprobación de Experiencias Formativas en Situaciones Reales de Trabajo (EFSRT) del módulo', 'Documento en PDF emitido o visado por el Área Académica que acredita haber cumplido y aprobado las horas de EFSRT del módulo formativo (Art. 14.2 y 35.1 D.S. 010-2017-MINEDU).', true, 1),

        -- 2. p4-fila-05: Expedición de Título (Ley 30512 Art. 16.a; D.S. 010-2017 Arts. 33.b, 36, 37, 88 y 90)
        ('p4-fila-05', 'REQ-TIT-02', 'Diploma de Grado de Bachiller Técnico y Constancia de Egresado en PDF', 'Acreditación de haber obtenido el Grado de Bachiller Técnico y culminado el plan de estudios (Art. 16.a Ley 30512 y Art. 90.d D.S. 010-2017-MINEDU).', true, 1),
        ('p4-fila-05', 'REQ-TIT-03', 'Acta de Aprobación de Trabajo de Aplicación Profesional o Examen de Suficiencia Profesional y Constancia de No Adeudar', 'Acta oficial firmada por el jurado evaluador y constancia de no adeudar bienes/obligaciones al IESTP Suiza (Art. 16.a Ley 30512 y Proceso de Titulación TUPA pág. 4).', true, 2),

        -- 3. p4-fila-07: Visación de Certificado de Estudios Superiores (D.S. 010-2017 Arts. 44 y 83.1.f)
        ('p4-fila-07', 'REQ-VIS-02', 'Certificado de Estudios Superiores (6 Semestres) escaneado en PDF para cotejo', 'Copia legible en PDF del Certificado de Estudios emitido por el instituto para verificación contra actas oficiales (Art. 83.1.f y 83.4 D.S. 010-2017-MINEDU).', true, 1),

        -- 4. p4-fila-10: Inscripción de Título (Ley 30512 Art. 40; D.S. 010-2017 Arts. 87, 88 y 90)
        ('p4-fila-10', 'REQ-INS-01', 'Ficha Oficial de Registro de Título según formato aprobado por el MINEDU', 'Ficha de datos académicos para inscripción en el Registro Nacional de Certificados, Grados y Títulos del MINEDU (Art. 90.b D.S. 010-2017-MINEDU y TUPA pág. 4).', true, 1),
        ('p4-fila-10', 'REQ-INS-02', 'Certificado de Estudios (6 semestres), Grado de Bachiller Técnico y Diploma de Título escaneado (anverso y reverso)', 'Expediente digital en PDF con el consolidado de notas, diploma de Bachiller Técnico y Título Profesional para remisión al MINEDU (Art. 90.c-e D.S. 010-2017-MINEDU).', true, 2),

        -- 5. p4-fila-15: Modificación de Datos del Título (D.S. 010-2017 Art. 45 y 93)
        ('p4-fila-15', 'REQ-RECT-02', 'Documento oficial probatorio (Partida de Nacimiento, DNI, Escritura Pública Notarial o Sentencia Judicial)', 'Sustento legal en PDF que acredita fehacientemente el nombre, apellido o dato correcto a rectificar (Art. 45.1.b y Art. 93.2 D.S. 010-2017-MINEDU).', true, 1),

        -- 6. p5-fila-07: Certificado de Bachillerato / Grado de Bachiller Técnico (Ley 30512 Art. 15.1.a; D.S. 010-2017 Arts. 31, 32.a, 37 y 89)
        ('p5-fila-07', 'REQ-BACH-02', 'Certificado de Estudios Superiores (mínimo 120 créditos aprobados) y Constancia de culminación de EFSRT', 'Acreditación de haber aprobado la totalidad de unidades didácticas y Experiencias Formativas en Situaciones Reales de Trabajo (Art. 15.1.a Ley 30512 y Art. 89.c D.S. 010-2017-MINEDU).', true, 1),
        ('p5-fila-07', 'REQ-BACH-03', 'Certificado o Constancia de acreditación de Idioma Extranjero (Inglés nivel básico) o Lengua Originaria', 'Certificado oficial requerido por el Art. 15.1.a de la Ley N.° 30512 y Art. 32.a del D.S. N.° 010-2017-MINEDU para obtener el Grado de Bachiller Técnico.', true, 2),

        -- 7. p5-fila-09: Convalidación entre Planes de Estudios (D.S. 010-2017 Art. 28.4, 29 y 41)
        ('p5-fila-09', 'REQ-CONV-02', 'Certificado de Estudios oficial que acredite la aprobación de las unidades didácticas a convalidar', 'Certificado oficial en PDF con las calificaciones aprobatorias de las unidades didácticas cursadas (Art. 41.b D.S. 010-2017-MINEDU).', true, 1),
        ('p5-fila-09', 'REQ-CONV-03', 'Sílabos de las unidades didácticas aprobadas materia de convalidación', 'Sílabos visados en PDF para la evaluación técnica de equivalencia académica (mínimo 80% de coincidencia de contenidos según MPA y Art. 41.c D.S. 010-2017-MINEDU).', true, 2),

        -- 8. p5-fila-10: Convalidación por Unidades de Competencia (Ley 30512 Arts. 18 y 20; D.S. 010-2017 Art. 29.1, 41 y 52-53)
        ('p5-fila-10', 'REQ-COMP-02', 'Certificado de Unidades de Competencia o Título de Técnico de CETPRO y Certificado de Educación Básica', 'Documento oficial en PDF que acredita la certificación de competencias o título CETPRO afín al programa de estudios (Art. 29.1 y Art. 53.b-c D.S. 010-2017-MINEDU).', true, 1),
        ('p5-fila-10', 'REQ-COMP-03', 'Sílabos o Plan de Estudios del programa formativo de origen (Opcional según modalidad)', 'Documento curricular de las unidades de competencia desarrolladas (Art. 41.c y Art. 53.d D.S. 010-2017-MINEDU).', false, 2),

        -- 9. p5-fila-11: Devolución de Expediente (TUO Ley 27444 Art. 164; D.S. 010-2017 Art. 83.4)
        ('p5-fila-11', 'REQ-DEV-02', 'Copia de DNI vigente del solicitante (o Carta Poder simple si actúa mediante representante)', 'Documento de identificación en PDF para acreditar titularidad del expediente (Art. 113 y 126 TUO Ley 27444).', true, 1),

        -- 10. p5-fila-18: Reserva de Matrícula - Ingresantes (D.S. 010-2017 Art. 25, 27.5, 27.6 y 40.2)
        ('p5-fila-18', 'REQ-RES-02', 'Constancia de Ingreso o Acreditación de Vacante alcanzada en el Proceso de Admisión', 'Documento o constancia en PDF que acredita haber obtenido vacante en el examen de admisión ordinaria o por exoneración del IESTP Suiza (Art. 25 y 27.5 D.S. 010-2017-MINEDU).', true, 1),

        -- 11. p5-fila-19: Licencia de Estudios - Estudiantes Antiguos (D.S. 010-2017 Art. 27.5, 27.6 y 40.1)
        ('p5-fila-19', 'REQ-LIC-02', 'Ficha de Matrícula vigente y documento probatorio de la causa justificada (salud, trabajo o fuerza mayor)', 'Sustento documental en PDF de la causa justificada prevista en el Reglamento Interno conforme al Art. 27.5 del D.S. N.° 010-2017-MINEDU.', true, 1),

        -- 12. p5-fila-20: Traslado Interno (D.S. 010-2017 Art. 30, 43.1 y 43.3)
        ('p5-fila-20', 'REQ-TRI-02', 'Boleta de Notas o Récord Académico que acredite haber concluido al menos el primer (I) ciclo académico', 'Documento académico en PDF para verificar la culminación mínima del I semestre y evaluar vacante en la carrera de destino (Art. 30 y Art. 43.3 D.S. 010-2017-MINEDU).', true, 1),

        -- 13. p5-fila-21: Traslado Externo (D.S. 010-2017 Art. 30, 43.2 y 43.3)
        ('p5-fila-21', 'REQ-TRE-02', 'Certificado de Estudios oficial del IES o EES de procedencia (mínimo I ciclo académico concluido)', 'Certificado oficial de estudios emitido por la institución de educación superior de origen (Art. 30 y Art. 43.2.b D.S. 010-2017-MINEDU).', true, 2),
        ('p5-fila-21', 'REQ-TRE-03', 'Sílabos visados de las unidades didácticas aprobadas en la institución de origen (Opcional para convalidación)', 'Sílabos en PDF para la convalidación de unidades didácticas con el plan de estudios del IESTP Suiza (Art. 41.c D.S. 010-2017-MINEDU).', false, 3),

        -- 14. p6-fila-04: Titulación de Otros Institutos Tecnológicos (Ley 30512 Art. 15.3; D.S. 010-2017 Art. 34 y 47)
        ('p6-fila-04', 'REQ-TITO-02', 'Resolución o documento oficial de la DRE que designa al IESTP Suiza para tramitar el título', 'Acto resolutivo de la Dirección Regional de Educación que autoriza tramitar el título ante el IESTP Suiza por cierre de la institución de origen (Art. 34.1 y Art. 47.1 D.S. 010-2017-MINEDU).', true, 1),
        ('p6-fila-04', 'REQ-TITO-03', 'Certificado de Estudios oficiales (6 semestres), Constancia de Egresado, EFSRT e Idioma Extranjero', 'Carpeta académica completa en PDF emitida por la DRE o el instituto tecnológico de origen (Art. 34.2 y Art. 47.2 D.S. 010-2017-MINEDU).', true, 2)
    )
    INSERT INTO sigd_doc.tupa_requisito_documental (
        id_procedimiento,
        registro_version_id,
        codigo,
        nombre,
        descripcion,
        tipo_requisito,
        es_anexo_digital,
        obligatorio,
        orden,
        formatos_permitidos,
        activo,
        fuente_original,
        proveniencia,
        estado_homologacion,
        id_anexo
    )
    SELECT
        p.id_procedimiento,
        p.registro_version_id,
        nr.codigo_req,
        nr.nombre,
        nr.descripcion,
        'DOCUMENTAL',
        true,
        nr.obligatorio,
        nr.orden_req,
        'application/pdf',
        true,
        'TUPA 2026 IESTP Suiza + D.S. 010-2017-MINEDU Cap. VIII',
        'OFICIAL_SUIZA',
        'PENDIENTE_HOMOLOGACION',
        NULL
    FROM nuevos_requisitos nr
    JOIN sigd_doc.tupa_procedimiento p
      ON p.id_version = v_id_version
     AND p.codigo_ref = nr.codigo_ref
    WHERE NOT EXISTS (
        SELECT 1
          FROM sigd_doc.tupa_requisito_documental r
         WHERE r.id_procedimiento = p.id_procedimiento
           AND r.codigo = nr.codigo_req
    );
END $$;

COMMIT;
