-- =============================================================================
-- Migración 62 · Esquema sigd_org · Normalización Aditiva de Catálogo de Permisos (RBAC-02)
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   1) Agregar metadatos de gobernanza en sigd_org.permiso_sistema sin alterar
--      códigos históricos ni romper FKs existentes.
--   2) Incorporar permisos granulares faltantes de DocuCore, Expedientes,
--      Tesorería, Auditoría y Portal Ciudadano.
--   3) Marcar códigos heredados redundantes (EXPEDIENTE_LEER, FIRMA_FIRMAR,
--      TUPA_ACTIVAR) en estado COMPATIBILIDAD apuntando a su código canónico,
--      preservando compatibilidad transitoria sin borrar filas históricas.
-- =============================================================================

BEGIN;

ALTER TABLE sigd_org.permiso_sistema
    ADD COLUMN IF NOT EXISTS categoria VARCHAR(30) NOT NULL DEFAULT 'SISTEMA',
    ADD COLUMN IF NOT EXISTS estado_catalogo VARCHAR(20) NOT NULL DEFAULT 'ACTIVO',
    ADD COLUMN IF NOT EXISTS codigo_reemplazo VARCHAR(60) NULL,
    ADD COLUMN IF NOT EXISTS es_privilegio_critico BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS descripcion TEXT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'sigd_org.permiso_sistema'::regclass
           AND conname = 'chk_permiso_estado_catalogo'
    ) THEN
        ALTER TABLE sigd_org.permiso_sistema
            ADD CONSTRAINT chk_permiso_estado_catalogo
            CHECK (estado_catalogo IN ('ACTIVO', 'COMPATIBILIDAD', 'RETIRADO'));
    END IF;
END $$;

-- 1. Insertar nuevos permisos granulares canónicos (aditivo, idempotente)
INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito, categoria, estado_catalogo, es_privilegio_critico, descripcion)
VALUES
    -- DocuCore (Gestión documental interna)
    ('DOCUMENTO_VER', 'Visualizar documentos institucionales según alcance y estado', 'AREA', 'DOCUCORE', 'ACTIVO', FALSE, 'Permite consultar borradores de la unidad emisora y emitidos destinados a la unidad.'),
    ('DOCUMENTO_REDACTAR', 'Redactar y editar borradores documentales', 'AREA', 'DOCUCORE', 'ACTIVO', FALSE, 'Permite crear y editar borradores de memorandos, informes y proveídos dentro de la unidad.'),
    ('DOCUMENTO_VINCULAR_EXPEDIENTE', 'Vincular documentos institucionales a expedientes', 'AREA', 'DOCUCORE', 'ACTIVO', FALSE, 'Permite asociar un documento interno con una actuación o expediente en trámite.'),
    ('DOCUMENTO_PREPARAR_FIRMA', 'Preparar documento para firma o consolidar sin firma', 'AREA', 'DOCUCORE', 'ACTIVO', FALSE, 'Permite congelar el contenido del borrador y pasarlo a preparación de firma o consolidación.'),
    ('DOCUMENTO_FIRMAR', 'Firmar digitalmente documentos oficiales en la unidad', 'AREA', 'DOCUCORE', 'ACTIVO', TRUE, 'Requiere facultad de despacho o encargatura vigente en la unidad emisora; nunca se hereda por jerarquía.'),
    ('DOCUMENTO_EMITIR', 'Emitir y numerar oficialmente documentos de la unidad', 'AREA', 'DOCUCORE', 'ACTIVO', TRUE, 'Permite consolidar emisión oficial tras firma y reglas de numeración vigentes.'),
    ('DOCUMENTO_RECEPCIONAR', 'Recepcionar documentos internos dirigidos a la unidad', 'AREA', 'DOCUCORE', 'ACTIVO', FALSE, 'Permite registrar recepción en la bandeja de la unidad destinataria.'),
    ('DOCUMENTO_ACUSAR', 'Registrar acuse de recibo documental', 'AREA', 'DOCUCORE', 'ACTIVO', FALSE, 'Permite confirmar acuse de recibo en la unidad destinataria.'),
    ('DOCUMENTO_ANULAR', 'Anular documentos internos con sustento WORM', 'AREA', 'DOCUCORE', 'ACTIVO', TRUE, 'Anulación excepcional registrada en bitácora inmutable.'),

    -- RutaDoc / Expedientes
    ('EXPEDIENTE_RADICAR', 'Radicar nuevos expedientes en Mesa de Partes', 'AREA', 'EXPEDIENTES', 'ACTIVO', FALSE, 'Permite registrar ingresos presenciales o virtuales en Mesa de Partes.'),
    ('EXPEDIENTE_CALIFICAR', 'Calificar requisitos formales de expedientes', 'AREA', 'EXPEDIENTES', 'ACTIVO', FALSE, 'Permite validar requisitos formales durante admisión documental.'),
    ('EXPEDIENTE_REVERTIR', 'Revertir custodia o movimiento excepcional con sustento', 'AREA', 'EXPEDIENTES', 'ACTIVO', TRUE, 'Acción compensatoria excepcional auditada en trazabilidad.'),

    -- Tesorería
    ('PAGO_VALIDAR', 'Validar y conciliar comprobantes de pago', 'AREA', 'TESORERIA', 'ACTIVO', FALSE, 'Permite verificar sustento financiero y conciliación en Tesorería.'),

    -- Auditoría / Comparación / Gobierno
    ('PERMISO_COMPARAR_VER', 'Consultar permisos efectivos y discrepancias RBAC', 'GLOBAL', 'AUDITORIA', 'ACTIVO', FALSE, 'Lectura técnica y de control interno del comparador de autorización.'),

    -- Portal Ciudadano
    ('CIUDADANO_TRAMITE_INICIAR', 'Iniciar trámites propios en Mesa de Partes Virtual', 'GLOBAL', 'PORTAL_CIUDADANO', 'ACTIVO', FALSE, 'Uso exclusivo de administrados en contexto PERSONAL/portal.'),
    ('CIUDADANO_EXPEDIENTE_VER', 'Consultar expedientes y casilla propios (BOLA PROPIO)', 'GLOBAL', 'PORTAL_CIUDADANO', 'ACTIVO', FALSE, 'Consulta acotada estrictamente al solicitante titular.')
ON CONFLICT (codigo) DO UPDATE
SET
    nombre = EXCLUDED.nombre,
    ambito = EXCLUDED.ambito,
    categoria = EXCLUDED.categoria,
    estado_catalogo = EXCLUDED.estado_catalogo,
    es_privilegio_critico = EXCLUDED.es_privilegio_critico,
    descripcion = EXCLUDED.descripcion;

-- 2. Clasificar permisos preexistentes (sin eliminar ninguno)
UPDATE sigd_org.permiso_sistema
   SET categoria = CASE
           WHEN codigo LIKE 'EXPEDIENTE_%' THEN 'EXPEDIENTES'
           WHEN codigo LIKE 'PAGO_%' OR codigo LIKE 'DEVOLUCION_%' THEN 'TESORERIA'
           WHEN codigo IN ('AUDITORIA_GLOBAL_VER', 'REPORTE_LEER') THEN 'AUDITORIA'
           WHEN codigo IN ('FIRMA_FIRMAR') THEN 'DOCUCORE'
           ELSE 'ADMINISTRACION'
       END,
       es_privilegio_critico = codigo IN (
           'EXPEDIENTE_RESOLVER', 'FIRMA_FIRMAR', 'DEVOLUCION_AUTORIZAR', 'DEVOLUCION_EJECUTAR',
           'ROLES_GESTIONAR', 'PERMISOS_GESTIONAR', 'PERFILES_GESTIONAR',
           'CONFIGURACION_GLOBAL_GESTIONAR', 'TUPA_ACTIVAR', 'TUPA_PUBLICAR'
       )
 WHERE codigo IN (
     'EXPEDIENTE_VER', 'EXPEDIENTE_RECIBIR', 'EXPEDIENTE_DERIVAR', 'EXPEDIENTE_OBSERVAR',
     'EXPEDIENTE_ATENDER', 'EXPEDIENTE_RESOLVER', 'EXPEDIENTE_ARCHIVAR', 'EXPEDIENTE_LEER',
     'PAGO_VER', 'PAGO_REGISTRAR', 'DEVOLUCION_REVISAR', 'DEVOLUCION_AUTORIZAR', 'DEVOLUCION_EJECUTAR',
     'AUDITORIA_GLOBAL_VER', 'REPORTE_LEER', 'FIRMA_FIRMAR',
     'ADMIN_USUARIOS', 'CUENTA_GESTIONAR', 'ORGANIZACION_GESTIONAR', 'ROLES_GESTIONAR',
     'PERMISOS_GESTIONAR', 'PERFILES_GESTIONAR', 'CONFIGURACION_GLOBAL_GESTIONAR',
     'TUPA_GESTIONAR', 'TUPA_ACTIVAR', 'TUPA_PUBLICAR'
 );

-- 3. Marcar códigos heredados en COMPATIBILIDAD con código de reemplazo explícito
UPDATE sigd_org.permiso_sistema
   SET estado_catalogo = 'COMPATIBILIDAD',
       codigo_reemplazo = CASE codigo
           WHEN 'EXPEDIENTE_LEER' THEN 'EXPEDIENTE_VER'
           WHEN 'FIRMA_FIRMAR' THEN 'DOCUMENTO_FIRMAR'
           WHEN 'TUPA_ACTIVAR' THEN 'TUPA_PUBLICAR'
           ELSE NULL
       END
 WHERE codigo IN ('EXPEDIENTE_LEER', 'FIRMA_FIRMAR', 'TUPA_ACTIVAR');

COMMIT;
