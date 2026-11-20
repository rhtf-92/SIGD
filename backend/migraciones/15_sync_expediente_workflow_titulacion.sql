-- =============================================================================
-- Sincronización del workflow académico EXP-2026-000001 con la fuente oficial.
--
-- El módulo de titulación persiste sus workflows en
-- backend/.data/titulacion-workflows.json, mientras que la consulta pública
-- (GET /api/v1/tramites/consulta-publica/:cut) lee exclusivamente
-- sigd_tra.expediente / sigd_doc.expediente. Mientras el módulo no escriba en
-- PostgreSQL, todo CUT creado desde esa pantalla es invisible para la consulta
-- pública. Esta migración register el expediente del demo para alinear ambos
-- almacenes; es idempotente y no altera CUTs ya existentes.
--
-- El estado se registra como REGISTRADO (vigente). Un expediente ANULADO
-- deliberadamente no se publica: consultaPublica.service.ts filtra
-- `e.estado <> 'ANULADO'` para no revelar la existencia de un CUT cancelado.
-- =============================================================================

-- Solicitante del workflow (DNI 42657217, Armando Macedo Saavedra).
-- La migración 08 ya registró a esta persona con un UUID aleatorio; resolver
-- por número de documento evita el ON CONFLICT silencioso que dejaba huérfano
-- el INSERT en persona_natural (violación de llave foránea).
DO $mig15$
DECLARE
    v_persona UUID;
BEGIN
    SELECT id_persona INTO v_persona
      FROM sigd_auth.persona
     WHERE id_documento = '42657217';

    IF v_persona IS NULL THEN
        INSERT INTO sigd_auth.persona (id_persona, tipo, id_documento)
        VALUES ('b0000000-0000-0000-0000-000000000001', 'NATURAL', '42657217')
        RETURNING id_persona INTO v_persona;
    END IF;

    INSERT INTO sigd_auth.persona_natural
           (id_persona, nombres, apellidos, nombre_completo, correo)
    VALUES (v_persona,
            'Armando', 'Macedo Saavedra', 'Armando Macedo Saavedra',
            'armandomacedo@gmail.com')
    ON CONFLICT (id_persona) DO NOTHING;

    -- Expediente documental (sigd_doc) y de trámite (sigd_tra) comparten
    -- expediente_id, tal como exige el join de ConsultaPublicaService.
    INSERT INTO sigd_doc.expediente
           (expediente_id, tipo_tramite_id, codigo_expediente, asunto,
            solicitante_id, estado, fecha_registro, fecha_limite)
    VALUES ('a0000000-0000-0000-0000-000000000001',
            '00000000-0000-0000-0000-000000000002',
            'EXP-2026-000001',
            'Quiero dar mi examen de ingles y portugues',
            v_persona,
            'REGISTRADO',
            '2026-11-19T13:00:00Z',
            '2026-12-31T13:00:00Z')
    ON CONFLICT DO NOTHING;

    INSERT INTO sigd_tra.expediente
           (expediente_id, codigo_expediente, numero, dni_solicitante,
            tipo_documental_id, solicitante_id, estado, fecha_radicacion,
            fecha_limite, id_tipo_tramite_tupa, asunto, nombre_solicitante,
            correo_notificacion, canal_recepcion, total_folios,
            fecha_envio_real, fuera_de_horario)
    VALUES ('a0000000-0000-0000-0000-000000000001',
            'EXP-2026-000001',
            'EXP-2026-000001',
            '42657217',
            '10000000-0000-0000-0000-000000000001',
            v_persona,
            'REGISTRADO',
            '2026-11-19T13:00:00Z',
            '2026-12-31T13:00:00Z',
            '00000000-0000-0000-0000-000000000002',
            'Quiero dar mi examen de ingles y portugues',
            'Armando Macedo Saavedra',
            'armandomacedo@gmail.com',
            'MESA_VIRTUAL',
            3,
            '2026-11-19T13:00:00Z',
            FALSE)
    ON CONFLICT DO NOTHING;
END
$mig15$;
