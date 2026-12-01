-- =============================================================================
-- Migracion 24 - Habilitacion inicial de medios de pago en Tesoreria
-- Sistema Integral de Gestion Documentaria (SIGD) - IESTP "Suiza"
-- -----------------------------------------------------------------------------
-- Objetivo:
--   Activar por defecto los canales CAJA, BANCO y YAPE con datos referenciales
--   editables en Administracion -> Tesoreria cuando sigan desactivados y sin
--   configuracion previa, preservando cualquier cambio posterior del Administrador.
-- Sin BEGIN/COMMIT (gestionado por src/db/migrate.ts).
-- =============================================================================

INSERT INTO sigd_tes.medio_pago (
    codigo,
    nombre,
    activo,
    beneficiario,
    entidad_financiera,
    numero_cuenta_o_destino,
    instrucciones,
    requiere_numero_operacion,
    orden_visual
) VALUES
    (
        'CAJA',
        'Caja Institucional',
        TRUE,
        'IESTP "Suiza" — Oficina de Tesorería',
        'Caja de Tesorería (Sede Central)',
        'Ventanilla de Tesorería · Lun a Vie 08:00–16:30',
        'Acérquese a Tesorería indicando su código CUT u orden de pago. Conserve su recibo de ingresos y registre el número en línea o preséntelo en ventanilla.',
        TRUE,
        1
    ),
    (
        'BANCO',
        'Banco de la Nación / Transferencia',
        TRUE,
        'IESTP "Suiza" — Recursos Directamente Recaudados',
        'Banco de la Nación / Págalo.pe',
        'Cuenta institucional referencial (editable en Administración → Tesorería)',
        'Realice el abono por el monto exacto de su orden y registre el número de operación/voucher en Pagos y Tesorería o en la consulta de su CUT para validación.',
        TRUE,
        2
    ),
    (
        'YAPE',
        'Yape Institucional',
        TRUE,
        'IESTP "Suiza" — Tesorería',
        'Yape (BCP)',
        'Número institucional referencial (editable en Administración → Tesorería)',
        'Realice el yapeo por el monto exacto indicando su código CUT en el mensaje y registre el código de operación en Pagos y Tesorería para su validación.',
        TRUE,
        3
    )
ON CONFLICT (codigo) DO UPDATE
SET
    nombre = EXCLUDED.nombre,
    activo = TRUE,
    beneficiario = EXCLUDED.beneficiario,
    entidad_financiera = EXCLUDED.entidad_financiera,
    numero_cuenta_o_destino = EXCLUDED.numero_cuenta_o_destino,
    instrucciones = EXCLUDED.instrucciones,
    requiere_numero_operacion = EXCLUDED.requiere_numero_operacion,
    orden_visual = EXCLUDED.orden_visual,
    actualizado_en = now()
WHERE sigd_tes.medio_pago.activo = FALSE
  AND sigd_tes.medio_pago.beneficiario IS NULL
  AND sigd_tes.medio_pago.numero_cuenta_o_destino IS NULL;
