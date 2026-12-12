-- Reversión segura y condicionada de la Migración 50 (B_JACOBO — Etapa 5B Bloque 05).
-- Bloquea cualquier eliminación destructiva si existen comunicaciones, entregas, actuaciones,
-- relaciones documentales, adjuntos binarios, ítems solicitados, atenciones de ítems o
-- documentos elaborados con las plantillas preliminares incorporadas por M50.
-- NUNCA utiliza DROP CASCADE ni modifica tablas o plantillas históricas previas (M01–M49).
-- Regla DDL > 21: Sin BEGIN ni COMMIT explícitos en nivel superior.

DO $rev50_guardia$
DECLARE
  v_comunicaciones INTEGER := 0;
  v_entregas INTEGER := 0;
  v_actuaciones INTEGER := 0;
  v_relaciones INTEGER := 0;
  v_adjuntos INTEGER := 0;
  v_items INTEGER := 0;
  v_items_atencion INTEGER := 0;
  v_docs_nuevos_tipos INTEGER := 0;
  v_plantillas_oficiales INTEGER := 0;
BEGIN
  IF to_regclass('sigd_doc.comunicacion_institucional') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_comunicaciones FROM sigd_doc.comunicacion_institucional;
    IF v_comunicaciones > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % comunicaciones registradas en sigd_doc.comunicacion_institucional.', v_comunicaciones;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.comunicacion_destinatario') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_entregas FROM sigd_doc.comunicacion_destinatario;
    IF v_entregas > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % entregas registradas en sigd_doc.comunicacion_destinatario.', v_entregas;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.comunicacion_actuacion') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_actuaciones FROM sigd_doc.comunicacion_actuacion;
    IF v_actuaciones > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % actuaciones WORM en sigd_doc.comunicacion_actuacion.', v_actuaciones;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.documento_relacion') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_relaciones FROM sigd_doc.documento_relacion;
    IF v_relaciones > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % relaciones documentales en sigd_doc.documento_relacion.', v_relaciones;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.documento_institucional_adjunto') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_adjuntos FROM sigd_doc.documento_institucional_adjunto;
    IF v_adjuntos > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % adjuntos binarios en sigd_doc.documento_institucional_adjunto.', v_adjuntos;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.documento_item_solicitud') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_items FROM sigd_doc.documento_item_solicitud;
    IF v_items > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % ítems de solicitud en sigd_doc.documento_item_solicitud.', v_items;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.comunicacion_item_atencion') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_items_atencion FROM sigd_doc.comunicacion_item_atencion;
    IF v_items_atencion > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % atenciones de ítems en sigd_doc.comunicacion_item_atencion.', v_items_atencion;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.documento_institucional') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_docs_nuevos_tipos
      FROM sigd_doc.documento_institucional
     WHERE tipo_codigo IN ('CARTA', 'SOLICITUD_INTERNA', 'REQUERIMIENTO_MATERIALES');
    IF v_docs_nuevos_tipos > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % documentos elaborados con los tipos CARTA, SOLICITUD_INTERNA o REQUERIMIENTO_MATERIALES.', v_docs_nuevos_tipos;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.plantilla_documento') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_plantillas_oficiales
      FROM sigd_doc.plantilla_documento
     WHERE codigo IN ('CARTA', 'SOLICITUD_INTERNA', 'REQUERIMIENTO_MATERIALES')
       AND (es_oficial = TRUE OR estado_aprobacion <> 'BORRADOR_TECNICO_PENDIENTE_APROBACION');
    IF v_plantillas_oficiales > 0 THEN
      RAISE EXCEPTION 'Reversión M50 bloqueada: existen % plantillas preliminares ya ratificadas o modificadas.', v_plantillas_oficiales;
    END IF;
  END IF;
END
$rev50_guardia$;

-- Retirar únicamente plantillas y tipos preliminares introducidos por M50 (sin tocar los 18 históricos)
DELETE FROM sigd_doc.plantilla_documento
 WHERE codigo IN ('CARTA', 'SOLICITUD_INTERNA', 'REQUERIMIENTO_MATERIALES')
   AND es_oficial = FALSE
   AND estado_aprobacion = 'BORRADOR_TECNICO_PENDIENTE_APROBACION';

DELETE FROM sigd_doc.tipo_documento
 WHERE codigo IN ('CARTA', 'SOLICITUD_INTERNA', 'REQUERIMIENTO_MATERIALES')
   AND NOT EXISTS (
     SELECT 1 FROM sigd_doc.documento_institucional d
      WHERE d.tipo_codigo = sigd_doc.tipo_documento.codigo
   );

-- Eliminación en orden inverso de dependencias, estrictamente con RESTRICT (nunca CASCADE)
DROP TRIGGER IF EXISTS trg_validar_comunicacion_item_atencion ON sigd_doc.comunicacion_item_atencion;
DROP FUNCTION IF EXISTS sigd_doc.validar_comunicacion_item_atencion() RESTRICT;
DROP TABLE IF EXISTS sigd_doc.comunicacion_item_atencion RESTRICT;

DROP TRIGGER IF EXISTS trg_proteger_item_solicitud_inmutable ON sigd_doc.documento_item_solicitud;
DROP FUNCTION IF EXISTS sigd_doc.proteger_item_solicitud_inmutable() RESTRICT;
DROP TABLE IF EXISTS sigd_doc.documento_item_solicitud RESTRICT;

DROP TRIGGER IF EXISTS trg_proteger_adjunto_institucional ON sigd_doc.documento_institucional_adjunto;
DROP FUNCTION IF EXISTS sigd_doc.proteger_adjunto_institucional() RESTRICT;
DROP TABLE IF EXISTS sigd_doc.documento_institucional_adjunto RESTRICT;

DROP TRIGGER IF EXISTS trg_validar_documento_relacion ON sigd_doc.documento_relacion;
DROP FUNCTION IF EXISTS sigd_doc.validar_documento_relacion() RESTRICT;
DROP TABLE IF EXISTS sigd_doc.documento_relacion RESTRICT;

DROP TRIGGER IF EXISTS trg_proteger_comunicacion_actuacion ON sigd_doc.comunicacion_actuacion;
DROP FUNCTION IF EXISTS sigd_doc.proteger_comunicacion_actuacion() RESTRICT;
DROP TABLE IF EXISTS sigd_doc.comunicacion_actuacion RESTRICT;

DROP TABLE IF EXISTS sigd_doc.comunicacion_destinatario RESTRICT;

DROP TRIGGER IF EXISTS trg_proteger_comunicacion_institucional ON sigd_doc.comunicacion_institucional;
DROP FUNCTION IF EXISTS sigd_doc.proteger_comunicacion_institucional() RESTRICT;
DROP TABLE IF EXISTS sigd_doc.comunicacion_institucional RESTRICT;
