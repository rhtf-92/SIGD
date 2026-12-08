-- =============================================================================
-- Migración 63 · Esquema sigd_org · Normalización de Perfiles Operativos (RBAC-02)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1) Reutilizar los 9 perfiles operativos existentes sin duplicar funciones:
--      - ADMINISTRADOR_SIGD        -> Administrador técnico (sin negocio/firma)
--      - GESTOR_RECEPCION_DOCUMENTAL -> Mesa de Partes
--      - GESTOR_AREA_ACADEMICA     -> Especialista
--      - GESTOR_ADMINISTRATIVO     -> Secretaría
--      - APROBADOR_DIRECCION       -> Dirección General
--      - GESTOR_TESORERIA          -> Tesorería
--      (+ APROBADOR_TUPA, GESTOR_TUPA, AUTORIZADOR_DEVOLUCION intactos)
--   2) Incorporar los 4 perfiles faltantes solicitados en RBAC-02:
--      - COORDINADOR_UNIDAD        -> Coordinador o jefe de unidad
--      - SUBDIRECTOR_ACADEMICO     -> Subdirección Académica
--      - AUDITOR_INSTITUCIONAL     -> Auditoría / Control interno (solo lectura)
--      - CIUDADANO_PORTAL          -> Ciudadano (capacidades de portal BOLA PROPIO)
--   3) Mapear sigd_org.perfil_permiso completo y consistente con M62.
-- =============================================================================

BEGIN;

ALTER TABLE sigd_org.perfil_operativo
    ADD COLUMN IF NOT EXISTS categoria_funcional VARCHAR(30) NOT NULL DEFAULT 'OPERATIVO',
    ADD COLUMN IF NOT EXISTS solo_lectura BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS es_administracion_tecnica BOOLEAN NOT NULL DEFAULT FALSE;

-- 1. Crear únicamente los perfiles faltantes (sin duplicar los existentes)
INSERT INTO sigd_org.perfil_operativo (codigo, nombre, descripcion, categoria_funcional, solo_lectura, es_administracion_tecnica)
VALUES
    ('COORDINADOR_UNIDAD', 'Coordinador / Jefe de Unidad', 'Conducción operativa de unidad o coordinación académica; gestión de expedientes y emisión documental de su área sin firma directoral implícita.', 'JEFATURA_UNIDAD', FALSE, FALSE),
    ('SUBDIRECTOR_ACADEMICO', 'Subdirección Académica', 'Dirección y aprobación académica acotada a Subdirección Académica (SDA) sin heredar firma sobre otras unidades.', 'SUBDIRECCION', FALSE, FALSE),
    ('AUDITOR_INSTITUCIONAL', 'Auditor Institucional', 'Supervisión e inspección estricta de solo lectura sobre bitácora, trazabilidad, reportes y comparador de permisos.', 'AUDITORIA', TRUE, FALSE),
    ('CIUDADANO_PORTAL', 'Ciudadano Portal', 'Capacidades acotadas de ciudadano/administrado para trámites y consultas propias bajo BOLA PROPIO.', 'PORTAL_CIUDADANO', FALSE, FALSE)
ON CONFLICT (codigo) DO UPDATE
SET
    nombre = EXCLUDED.nombre,
    descripcion = EXCLUDED.descripcion,
    categoria_funcional = EXCLUDED.categoria_funcional,
    solo_lectura = EXCLUDED.solo_lectura,
    es_administracion_tecnica = EXCLUDED.es_administracion_tecnica;

-- Actualizar metadatos de perfiles existentes
UPDATE sigd_org.perfil_operativo
   SET categoria_funcional = CASE codigo
           WHEN 'ADMINISTRADOR_SIGD' THEN 'ADMIN_TECNICO'
           WHEN 'GESTOR_RECEPCION_DOCUMENTAL' THEN 'MESA_PARTES'
           WHEN 'GESTOR_AREA_ACADEMICA' THEN 'ESPECIALISTA'
           WHEN 'GESTOR_ADMINISTRATIVO' THEN 'SECRETARIA'
           WHEN 'APROBADOR_DIRECCION' THEN 'DIRECCION_GENERAL'
           WHEN 'GESTOR_TESORERIA' THEN 'TESORERIA'
           WHEN 'GESTOR_TUPA' THEN 'TUPA_GESTION'
           WHEN 'APROBADOR_TUPA' THEN 'TUPA_APROBACION'
           WHEN 'AUTORIZADOR_DEVOLUCION' THEN 'TESORERIA_AUTORIZACION'
           ELSE categoria_funcional
       END,
       es_administracion_tecnica = (codigo = 'ADMINISTRADOR_SIGD')
 WHERE codigo IN (
     'ADMINISTRADOR_SIGD', 'GESTOR_RECEPCION_DOCUMENTAL', 'GESTOR_AREA_ACADEMICA',
     'GESTOR_ADMINISTRATIVO', 'APROBADOR_DIRECCION', 'GESTOR_TESORERIA',
     'GESTOR_TUPA', 'APROBADOR_TUPA', 'AUTORIZADOR_DEVOLUCION'
 );

-- 2. Mapear permisos granulares a los perfiles existentes y nuevos (aditivo, sin eliminar legacy compatibles)
-- 2.1 ADMINISTRADOR_SIGD (técnico estricto: cero negocio ni firma)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'ADMINISTRADOR_SIGD'
   AND p.codigo IN (
       'ADMIN_USUARIOS', 'CUENTA_GESTIONAR', 'ORGANIZACION_GESTIONAR',
       'ROLES_GESTIONAR', 'PERFILES_GESTIONAR', 'PERMISOS_GESTIONAR',
       'CONFIGURACION_GLOBAL_GESTIONAR', 'AUDITORIA_GLOBAL_VER',
       'PERMISO_COMPARAR_VER', 'TUPA_GESTIONAR', 'REPORTE_LEER'
   )
ON CONFLICT DO NOTHING;

-- 2.2 GESTOR_RECEPCION_DOCUMENTAL (Mesa de Partes)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'GESTOR_RECEPCION_DOCUMENTAL'
   AND p.codigo IN (
       'EXPEDIENTE_VER', 'EXPEDIENTE_RADICAR', 'EXPEDIENTE_RECIBIR',
       'EXPEDIENTE_CALIFICAR', 'EXPEDIENTE_OBSERVAR', 'EXPEDIENTE_DERIVAR',
       'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_VINCULAR_EXPEDIENTE',
       'DOCUMENTO_PREPARAR_FIRMA', 'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR',
       'PAGO_REGISTRAR', 'DEVOLUCION_REVISAR'
   )
ON CONFLICT DO NOTHING;

-- 2.3 GESTOR_AREA_ACADEMICA (Especialista)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'GESTOR_AREA_ACADEMICA'
   AND p.codigo IN (
       'EXPEDIENTE_VER', 'EXPEDIENTE_RECIBIR', 'EXPEDIENTE_ATENDER',
       'EXPEDIENTE_OBSERVAR', 'EXPEDIENTE_DERIVAR',
       'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_VINCULAR_EXPEDIENTE',
       'DOCUMENTO_PREPARAR_FIRMA', 'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR'
   )
ON CONFLICT DO NOTHING;

-- 2.4 GESTOR_ADMINISTRATIVO (Secretaría)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'GESTOR_ADMINISTRATIVO'
   AND p.codigo IN (
       'EXPEDIENTE_VER', 'EXPEDIENTE_RECIBIR', 'EXPEDIENTE_OBSERVAR',
       'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_ARCHIVAR',
       'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_VINCULAR_EXPEDIENTE',
       'DOCUMENTO_PREPARAR_FIRMA', 'DOCUMENTO_EMITIR',
       'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR'
   )
ON CONFLICT DO NOTHING;

-- 2.5 COORDINADOR_UNIDAD (Coordinador / Jefe de Unidad)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'COORDINADOR_UNIDAD'
   AND p.codigo IN (
       'EXPEDIENTE_VER', 'EXPEDIENTE_RECIBIR', 'EXPEDIENTE_ATENDER',
       'EXPEDIENTE_OBSERVAR', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_ARCHIVAR',
       'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_VINCULAR_EXPEDIENTE',
       'DOCUMENTO_PREPARAR_FIRMA', 'DOCUMENTO_EMITIR', 'DOCUMENTO_ANULAR',
       'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR', 'REPORTE_LEER'
   )
ON CONFLICT DO NOTHING;

-- 2.6 SUBDIRECTOR_ACADEMICO (Subdirección Académica — acotada a su área)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'SUBDIRECTOR_ACADEMICO'
   AND p.codigo IN (
       'EXPEDIENTE_VER', 'EXPEDIENTE_RECIBIR', 'EXPEDIENTE_ATENDER',
       'EXPEDIENTE_OBSERVAR', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER', 'EXPEDIENTE_ARCHIVAR',
       'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_VINCULAR_EXPEDIENTE',
       'DOCUMENTO_PREPARAR_FIRMA', 'DOCUMENTO_FIRMAR', 'FIRMA_FIRMAR',
       'DOCUMENTO_EMITIR', 'DOCUMENTO_ANULAR',
       'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR', 'REPORTE_LEER'
   )
ON CONFLICT DO NOTHING;

-- 2.7 APROBADOR_DIRECCION (Dirección General)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'APROBADOR_DIRECCION'
   AND p.codigo IN (
       'EXPEDIENTE_VER', 'EXPEDIENTE_RECIBIR', 'EXPEDIENTE_ATENDER',
       'EXPEDIENTE_OBSERVAR', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_RESOLVER', 'EXPEDIENTE_ARCHIVAR',
       'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_VINCULAR_EXPEDIENTE',
       'DOCUMENTO_PREPARAR_FIRMA', 'DOCUMENTO_FIRMAR', 'FIRMA_FIRMAR',
       'DOCUMENTO_EMITIR', 'DOCUMENTO_ANULAR',
       'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR',
       'REPORTE_LEER'
   )
ON CONFLICT DO NOTHING;

-- 2.8 GESTOR_TESORERIA (Tesorería)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'GESTOR_TESORERIA'
   AND p.codigo IN (
       'PAGO_VER', 'PAGO_REGISTRAR', 'PAGO_VALIDAR',
       'DEVOLUCION_REVISAR', 'DEVOLUCION_EJECUTAR',
       'EXPEDIENTE_VER', 'EXPEDIENTE_RECIBIR', 'EXPEDIENTE_DERIVAR',
       'DOCUMENTO_VER', 'DOCUMENTO_REDACTAR', 'DOCUMENTO_RECEPCIONAR', 'DOCUMENTO_ACUSAR',
       'REPORTE_LEER'
   )
ON CONFLICT DO NOTHING;

-- 2.9 AUDITOR_INSTITUCIONAL (Auditor — estrictamente solo lectura)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'AUDITOR_INSTITUCIONAL'
   AND p.codigo IN (
       'AUDITORIA_GLOBAL_VER', 'REPORTE_LEER', 'PERMISO_COMPARAR_VER',
       'EXPEDIENTE_VER', 'DOCUMENTO_VER', 'PAGO_VER'
   )
ON CONFLICT DO NOTHING;

-- 2.10 CIUDADANO_PORTAL (Ciudadano — alcance BOLA PROPIO)
INSERT INTO sigd_org.perfil_permiso (perfil_id, permiso_id)
SELECT po.perfil_id, p.permiso_id
  FROM sigd_org.perfil_operativo po, sigd_org.permiso_sistema p
 WHERE po.codigo = 'CIUDADANO_PORTAL'
   AND p.codigo IN (
       'CIUDADANO_TRAMITE_INICIAR', 'CIUDADANO_EXPEDIENTE_VER', 'EXPEDIENTE_VER', 'PAGO_VER'
   )
ON CONFLICT DO NOTHING;

COMMIT;
