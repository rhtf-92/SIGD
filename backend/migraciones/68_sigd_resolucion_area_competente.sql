-- =============================================================================
-- MIGRACIÓN 68 · RESOLUCIÓN DIRECTA POR ÁREA COMPETENTE (SIN CUELLO DG)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- Habilita el cierre resolutivo directo (EN_REVISION / ATENDIDO -> RESUELTO)
-- mediante el evento RESOLUCION_AREA para procedimientos TUPA cuya competencia
-- recae en su área responsable (ventas, alquileres sin contrato, constancias,
-- cursos CI, prácticas, evaluaciones, CEPRETEC, etc.), sin requerir intervención
-- artificial de Dirección General ni alterar los procedimientos con firma DNIe.
-- 100% aditiva e idempotente.
-- =============================================================================

INSERT INTO sigd_rut.accion_tramite (codigo)
VALUES ('RESOLUCION_AREA')
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sigd_rut.transicion_estado_tramite (estado_anterior, evento, estado_nuevo)
VALUES
  ('EN_REVISION', 'RESOLUCION_AREA', 'RESUELTO'),
  ('ATENDIDO',    'RESOLUCION_AREA', 'RESUELTO')
ON CONFLICT (estado_anterior, evento) DO UPDATE
  SET estado_nuevo = EXCLUDED.estado_nuevo;
