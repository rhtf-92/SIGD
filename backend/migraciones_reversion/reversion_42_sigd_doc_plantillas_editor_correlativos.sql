-- Reversión segura y condicionada de la Migración 42 (B_JACOBO).
-- Bloquea cualquier pérdida de datos poblados: documentos, historial de eventos,
-- correlativos registrados/reservados, relaciones de sustitución o plantillas personalizadas/oficiales.
-- Nunca utiliza CASCADE y conserva las clasificaciones en sigd_doc.tipo_documento.
-- NO EJECUTAR sobre la base operativa poblada.

DO $rev42_guardia$
DECLARE
  v_docs INTEGER := 0;
  v_emitidos INTEGER := 0;
  v_sustituciones INTEGER := 0;
  v_eventos INTEGER := 0;
  v_series_total INTEGER := 0;
  v_series_consumidas INTEGER := 0;
  v_plantillas_custom INTEGER := 0;
BEGIN
  IF to_regclass('sigd_doc.documento_institucional') IS NOT NULL THEN
    SELECT COUNT(*)::int,
           COUNT(*) FILTER (WHERE estado IN ('RESERVADO_PARA_FIRMA', 'FIRMADO', 'EMITIDO', 'ENTREGADO', 'ARCHIVADO', 'SUSTITUIDO'))::int,
           COUNT(*) FILTER (WHERE documento_reemplazado_id IS NOT NULL)::int
      INTO v_docs, v_emitidos, v_sustituciones
      FROM sigd_doc.documento_institucional;

    IF v_sustituciones > 0 THEN
      RAISE EXCEPTION 'Reversión M42 bloqueada: existen % relaciones de sustitución documental en sigd_doc.documento_institucional.', v_sustituciones;
    END IF;
    IF v_emitidos > 0 THEN
      RAISE EXCEPTION 'Reversión M42 bloqueada: existen % documentos reservados/firmados/emitidos en sigd_doc.documento_institucional.', v_emitidos;
    END IF;
    IF v_docs > 0 THEN
      RAISE EXCEPTION 'Reversión M42 bloqueada: existen % documentos institucionales poblados en sigd_doc.documento_institucional.', v_docs;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.documento_institucional_evento') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_eventos FROM sigd_doc.documento_institucional_evento;
    IF v_eventos > 0 THEN
      RAISE EXCEPTION 'Reversión M42 bloqueada: existen % eventos de historial en sigd_doc.documento_institucional_evento.', v_eventos;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.correlativo_serie') IS NOT NULL THEN
    SELECT COUNT(*)::int,
           COUNT(*) FILTER (WHERE ultimo_correlativo > 0)::int
      INTO v_series_total, v_series_consumidas
      FROM sigd_doc.correlativo_serie;

    IF v_series_consumidas > 0 THEN
      RAISE EXCEPTION 'Reversión M42 bloqueada: existen % series de correlativos con numeración reservada/consumida.', v_series_consumidas;
    END IF;
    IF v_series_total > 0 THEN
      RAISE EXCEPTION 'Reversión M42 bloqueada: existen % series configuradas en sigd_doc.correlativo_serie.', v_series_total;
    END IF;
  END IF;

  IF to_regclass('sigd_doc.plantilla_documento') IS NOT NULL THEN
    SELECT COUNT(*)::int INTO v_plantillas_custom
      FROM sigd_doc.plantilla_documento
     WHERE es_oficial = TRUE
        OR estado_aprobacion <> 'BORRADOR_TECNICO_PENDIENTE_APROBACION'
        OR codigo NOT IN (
          'MEMORANDUM', 'MEMORANDUM_MULTIPLE', 'OFICIO', 'OFICIO_MULTIPLE',
          'INFORME', 'DICTAMEN', 'PROVEIDO_DERIVACION', 'ACTA', 'CONSTANCIA',
          'RESOLUCION_DIRECTORAL', 'CERTIFICADO', 'CONSTANCIA_EXPEDITO',
          'DOCUMENTO_ENTREGA', 'AUTORIZACION_ALQUILER', 'CERTIFICADO_ESTUDIOS',
          'CERTIFICADO_IDIOMAS', 'PAPELETA_ENTREGA', 'ACUSE_RECEPCION'
        );
    IF v_plantillas_custom > 0 THEN
      RAISE EXCEPTION 'Reversión M42 bloqueada: existen % plantillas oficiales o personalizadas en sigd_doc.plantilla_documento.', v_plantillas_custom;
    END IF;
  END IF;
END
$rev42_guardia$;

DROP TRIGGER IF EXISTS trg_proteger_evento_documento_institucional ON sigd_doc.documento_institucional_evento;
DROP FUNCTION IF EXISTS sigd_doc.proteger_evento_documento_institucional() RESTRICT;
DROP TRIGGER IF EXISTS trg_proteger_inmutabilidad_documento_emitido ON sigd_doc.documento_institucional;
DROP FUNCTION IF EXISTS sigd_doc.proteger_inmutabilidad_documento_emitido() RESTRICT;
DROP TABLE IF EXISTS sigd_doc.documento_institucional_evento RESTRICT;
DROP INDEX IF EXISTS sigd_doc.uq_doc_inst_correlativo_serie_numero;
DROP INDEX IF EXISTS sigd_doc.uq_doc_inst_reemplaza_unico;
DROP INDEX IF EXISTS sigd_doc.idx_doc_inst_reemplazado;
DROP TABLE IF EXISTS sigd_doc.documento_institucional RESTRICT;
DROP TABLE IF EXISTS sigd_doc.correlativo_serie RESTRICT;
DROP TABLE IF EXISTS sigd_doc.plantilla_documento RESTRICT;
