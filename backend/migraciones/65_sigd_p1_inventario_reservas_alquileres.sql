-- =============================================================================
-- MIGRACIÓN 65 · BLOQUE P1: INVENTARIO LIGERO, RESERVAS TRANSACCIONALES,
-- OFERTAS PARCIALES, RECURSOS ALQUILABLES, CONTRATOS Y ENTREGAS/DEVOLUCIONES
-- Sistema Integral de Gestión Documentaria (SIGD) — IESTP Público «Suiza»
-- -----------------------------------------------------------------------------
-- 100% aditiva e idempotente. No inventa existencias (stock inicial = 0 hasta
-- registro real del área competente). No altera expedientes ni pagos históricos.
-- =============================================================================

-- 1. Catálogo operativo de inventario por producto/variante y área responsable
CREATE TABLE IF NOT EXISTS sigd_tra.inventario_producto (
  producto_id          UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tipo_tramite_codigo  VARCHAR(20)   NOT NULL,
  area_codigo          VARCHAR(30)   NOT NULL,
  nombre               VARCHAR(180)  NOT NULL,
  variante_codigo      VARCHAR(60)   NOT NULL DEFAULT 'UNICA',
  variante_etiqueta    VARCHAR(180)  NULL,
  unidad_medida        VARCHAR(40)   NOT NULL,
  cantidad_existente   NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (cantidad_existente >= 0),
  cantidad_reservada   NUMERIC(12,3) NOT NULL DEFAULT 0 CHECK (cantidad_reservada >= 0),
  precio_unitario_tupa NUMERIC(12,2) NOT NULL CHECK (precio_unitario_tupa >= 0),
  activo               BOOLEAN       NOT NULL DEFAULT TRUE,
  creado_en            TIMESTAMPTZ   NOT NULL DEFAULT now(),
  actualizado_en       TIMESTAMPTZ   NOT NULL DEFAULT now(),
  CONSTRAINT uq_inventario_tramite_variante UNIQUE (tipo_tramite_codigo, variante_codigo),
  CONSTRAINT ck_inventario_reservada_le_existente CHECK (cantidad_reservada <= cantidad_existente)
);

CREATE INDEX IF NOT EXISTS idx_inventario_producto_area
  ON sigd_tra.inventario_producto (area_codigo, tipo_tramite_codigo)
  WHERE activo = TRUE;

-- 2. Kardex / trazabilidad inmutable de movimientos de inventario
CREATE TABLE IF NOT EXISTS sigd_tra.inventario_movimiento (
  movimiento_id            UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  producto_id              UUID          NOT NULL REFERENCES sigd_tra.inventario_producto(producto_id) ON DELETE RESTRICT,
  expediente_id            UUID          NULL REFERENCES sigd_doc.expediente(expediente_id) ON DELETE SET NULL,
  tipo_movimiento          VARCHAR(30)   NOT NULL CHECK (
    tipo_movimiento IN (
      'INGRESO', 'SALIDA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO',
      'RESERVA', 'LIBERACION_RESERVA', 'ENTREGA_CONFIRMADA'
    )
  ),
  cantidad                 NUMERIC(12,3) NOT NULL CHECK (cantidad > 0),
  saldo_existente_antes    NUMERIC(12,3) NOT NULL,
  saldo_existente_despues  NUMERIC(12,3) NOT NULL,
  saldo_reservado_antes    NUMERIC(12,3) NOT NULL,
  saldo_reservado_despues  NUMERIC(12,3) NOT NULL,
  justificacion            TEXT          NOT NULL,
  registrado_por           UUID          NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en                TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_inventario_movimiento_prod
  ON sigd_tra.inventario_movimiento (producto_id, creado_en DESC);

-- 3. Catálogo de recursos alquilables individuales (distingue recursos concretos)
CREATE TABLE IF NOT EXISTS sigd_tra.recurso_alquilable (
  recurso_id                         UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  codigo                             VARCHAR(60)   NOT NULL UNIQUE,
  nombre                             VARCHAR(180)  NOT NULL,
  tipo_tramite_codigo                VARCHAR(20)   NOT NULL,
  area_codigo                        VARCHAR(30)   NOT NULL,
  capacidad_concurrente              INT           NOT NULL DEFAULT 1 CHECK (capacidad_concurrente >= 1),
  requiere_contrato                  BOOLEAN       NOT NULL DEFAULT FALSE,
  requiere_verificacion_horarios_sec BOOLEAN       NOT NULL DEFAULT FALSE,
  unidad_cobro_tipo                  VARCHAR(30)   NOT NULL,
  tarifa_unitaria                    NUMERIC(12,2) NOT NULL CHECK (tarifa_unitaria >= 0),
  activo                             BOOLEAN       NOT NULL DEFAULT TRUE,
  creado_en                          TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_recurso_alquilable_tramite
  ON sigd_tra.recurso_alquilable (tipo_tramite_codigo, area_codigo)
  WHERE activo = TRUE;

-- 4. Reservas transaccionales (productos y recursos alquilables) con TTL configurable
CREATE TABLE IF NOT EXISTS sigd_tra.reserva_disponibilidad (
  reserva_id         UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  expediente_id      UUID          NOT NULL REFERENCES sigd_doc.expediente(expediente_id) ON DELETE CASCADE,
  disponibilidad_id  UUID          NOT NULL REFERENCES sigd_tra.disponibilidad_tramite(id) ON DELETE CASCADE,
  tipo_reserva       VARCHAR(20)   NOT NULL CHECK (tipo_reserva IN ('PRODUCTO', 'RECURSO_ALQUILER')),
  producto_id        UUID          NULL REFERENCES sigd_tra.inventario_producto(producto_id) ON DELETE RESTRICT,
  recurso_id         UUID          NULL REFERENCES sigd_tra.recurso_alquilable(recurso_id) ON DELETE RESTRICT,
  cantidad_reservada NUMERIC(12,3) NOT NULL DEFAULT 1 CHECK (cantidad_reservada > 0),
  fecha_inicio       DATE          NULL,
  fecha_fin          DATE          NULL,
  hora_inicio        TIME          NULL,
  hora_fin           TIME          NULL,
  estado             VARCHAR(40)   NOT NULL DEFAULT 'RESERVADA_PENDIENTE_PAGO' CHECK (
    estado IN (
      'PENDIENTE_ACEPTACION_CIUDADANO',
      'RESERVADA_PENDIENTE_PAGO',
      'PAGADA_CONFIRMADA',
      'ENTREGADA',
      'DEVUELTA',
      'LIBERADA_VENCIMIENTO',
      'RECHAZADA_CIUDADANO',
      'CANCELADA'
    )
  ),
  expira_en          TIMESTAMPTZ   NULL,
  pago_verificado    BOOLEAN       NOT NULL DEFAULT FALSE,
  orden_pago_id      UUID          NULL,
  creado_por         UUID          NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en          TIMESTAMPTZ   NOT NULL DEFAULT now(),
  actualizado_en     TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reserva_disp_recurso_horario
  ON sigd_tra.reserva_disponibilidad (recurso_id, fecha_inicio, hora_inicio, hora_fin)
  WHERE estado IN ('RESERVADA_PENDIENTE_PAGO', 'PAGADA_CONFIRMADA', 'ENTREGADA');

CREATE INDEX IF NOT EXISTS idx_reserva_disp_exp
  ON sigd_tra.reserva_disponibilidad (expediente_id, creado_en DESC);

-- 5. Ofertas de disponibilidad parcial o modificación de condiciones (no altera FUT original)
CREATE TABLE IF NOT EXISTS sigd_tra.oferta_disponibilidad_parcial (
  oferta_id                UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  expediente_id            UUID          NOT NULL REFERENCES sigd_doc.expediente(expediente_id) ON DELETE CASCADE,
  disponibilidad_id        UUID          NOT NULL REFERENCES sigd_tra.disponibilidad_tramite(id) ON DELETE CASCADE,
  cantidad_solicitada      NUMERIC(12,3) NOT NULL,
  cantidad_ofrecida        NUMERIC(12,3) NOT NULL CHECK (cantidad_ofrecida > 0),
  variante_ofrecida        VARCHAR(120)  NULL,
  precio_unitario_ofrecido NUMERIC(12,2) NOT NULL CHECK (precio_unitario_ofrecido >= 0),
  importe_total_ofrecido   NUMERIC(12,2) NOT NULL CHECK (importe_total_ofrecido >= 0),
  unidad_cobro             VARCHAR(40)   NOT NULL,
  condiciones              TEXT          NOT NULL,
  estado                   VARCHAR(30)   NOT NULL DEFAULT 'PENDIENTE_RESPUESTA' CHECK (
    estado IN ('PENDIENTE_RESPUESTA', 'ACEPTADA', 'RECHAZADA', 'EXPIRADA')
  ),
  emitida_por              UUID          NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  emitida_en               TIMESTAMPTZ   NOT NULL DEFAULT now(),
  respondida_en            TIMESTAMPTZ   NULL,
  respondida_por_usuario   UUID          NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  canal_respuesta          VARCHAR(40)   NULL,
  observacion_ciudadano    TEXT          NULL
);

CREATE INDEX IF NOT EXISTS idx_oferta_parcial_exp
  ON sigd_tra.oferta_disponibilidad_parcial (expediente_id, emitida_en DESC);

-- 6. Registro formal de contratos de alquiler (SUZ26-011 y SUZ26-015)
CREATE TABLE IF NOT EXISTS sigd_tra.contrato_alquiler (
  contrato_id                        UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  expediente_id                      UUID          NOT NULL UNIQUE REFERENCES sigd_doc.expediente(expediente_id) ON DELETE CASCADE,
  numero_contrato                    VARCHAR(80)   NOT NULL UNIQUE,
  tipo_tramite_codigo                VARCHAR(20)   NOT NULL,
  recurso_id                         UUID          NULL REFERENCES sigd_tra.recurso_alquilable(recurso_id) ON DELETE RESTRICT,
  arrendatario_nombre                VARCHAR(240)  NOT NULL,
  arrendatario_documento             VARCHAR(30)   NOT NULL,
  fecha_inicio                       DATE          NOT NULL,
  fecha_fin                          DATE          NULL,
  monto_pactado                      NUMERIC(12,2) NOT NULL CHECK (monto_pactado >= 0),
  condiciones_especiales             TEXT          NULL,
  estado                             VARCHAR(30)   NOT NULL DEFAULT 'BORRADOR' CHECK (
    estado IN ('BORRADOR', 'PENDIENTE_FIRMA', 'SUSCRITO', 'VIGENTE', 'CULMINADO', 'RESUELTO')
  ),
  documento_adjunto_id               UUID          NULL,
  autorizacion_horarios_sec_verificada BOOLEAN     NOT NULL DEFAULT FALSE,
  autorizacion_dg_emitida            BOOLEAN       NOT NULL DEFAULT FALSE,
  creado_por                         UUID          NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en                          TIMESTAMPTZ   NOT NULL DEFAULT now(),
  actualizado_en                     TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- 7. Registro trazable de autorización de entrega, entrega real y devolución
CREATE TABLE IF NOT EXISTS sigd_tra.registro_entrega_devolucion (
  entrega_id                UUID          NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  expediente_id             UUID          NOT NULL REFERENCES sigd_doc.expediente(expediente_id) ON DELETE CASCADE,
  tipo_evento               VARCHAR(30)   NOT NULL CHECK (
    tipo_evento IN ('AUTORIZACION_ENTREGA', 'ENTREGA_REALIZADA', 'DEVOLUCION_RECURSO', 'CONFORMIDAD_CIERRE')
  ),
  cantidad_entregada        NUMERIC(12,3) NULL,
  estado_recurso_devolucion VARCHAR(60)   NULL,
  observaciones             TEXT          NULL,
  documento_adjunto_id      UUID          NULL,
  registrado_por            UUID          NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en                 TIMESTAMPTZ   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entrega_devolucion_exp
  ON sigd_tra.registro_entrega_devolucion (expediente_id, creado_en DESC);

-- 8. Poblar estructura base del catálogo de productos (stock inicial = 0; sin inventar existencias)
INSERT INTO sigd_tra.inventario_producto (
  tipo_tramite_codigo, area_codigo, nombre, variante_codigo, variante_etiqueta,
  unidad_medida, cantidad_existente, cantidad_reservada, precio_unitario_tupa
) VALUES
  ('SUZ26-019', 'COORD_MFOR', 'Mangos (por ciento = 100 unidades)', 'UNICA', 'Ciento de mangos (100 u.)', 'CIENTO', 0, 0, 15.00),
  ('SUZ26-020', 'COORD_PAGR', 'Patos BB', 'UNICA', 'Pato BB (unidad)', 'UNIDAD', 0, 0, 15.00),
  ('SUZ26-021', 'COORD_PAGR', 'Patos Pichones', 'HEMBRA', 'Pato Pichón Hembra', 'UNIDAD', 0, 0, 30.00),
  ('SUZ26-021', 'COORD_PAGR', 'Patos Pichones', 'MACHO', 'Pato Pichón Macho (Ref. SUZ26-022)', 'UNIDAD', 0, 0, 40.00),
  ('SUZ26-023', 'COORD_PAGR', 'Pati Pollos', 'UNICA', 'Pati Pollo (unidad)', 'UNIDAD', 0, 0, 15.00),
  ('SUZ26-024', 'COORD_PAGR', 'Patos Adultos Hembras', 'UNICA', 'Pato Adulto Hembra', 'UNIDAD', 0, 0, 40.00),
  ('SUZ26-025', 'COORD_PAGR', 'Patos Adultos Machos', 'TARIFA_50', 'Pato Adulto Macho — Tarifa TUPA S/ 50.00', 'UNIDAD', 0, 0, 50.00),
  ('SUZ26-025', 'COORD_PAGR', 'Patos Adultos Machos', 'TARIFA_55', 'Pato Adulto Macho — Tarifa TUPA S/ 55.00', 'UNIDAD', 0, 0, 55.00),
  ('SUZ26-026', 'COORD_PAGR', 'Porcino para consumo', 'UNICA', 'Porcino para consumo (kg)', 'KILOGRAMO', 0, 0, 20.00),
  ('SUZ26-027', 'COORD_PAGR', 'Porcino en pie', 'REPRODUCTOR', 'Porcino en pie — Reproductor (kg)', 'KILOGRAMO', 0, 0, 25.00),
  ('SUZ26-027', 'COORD_PAGR', 'Porcino en pie', 'CARNE', 'Porcino en pie — Carne (kg)', 'KILOGRAMO', 0, 0, 15.00),
  ('SUZ26-028', 'COORD_PAGR', 'Ganado vacuno', 'CARCASA', 'Ganado vacuno — Carcasa (kg)', 'KILOGRAMO', 0, 0, 20.00),
  ('SUZ26-028', 'COORD_PAGR', 'Ganado vacuno', 'EN_PIE', 'Ganado vacuno — En pie (kg)', 'KILOGRAMO', 0, 0, 15.00),
  ('SUZ26-029', 'COORD_PAGR', 'Servicio Productivo de Empadre', 'UNICA', 'Servicio de Empadre', 'SERVICIO', 0, 0, 50.00)
ON CONFLICT (tipo_tramite_codigo, variante_codigo) DO NOTHING;

-- 9. Poblar catálogo estructural de recursos alquilables individuales (capacidad 1 por recurso físico)
INSERT INTO sigd_tra.recurso_alquilable (
  codigo, nombre, tipo_tramite_codigo, area_codigo, capacidad_concurrente,
  requiere_contrato, requiere_verificacion_horarios_sec, unidad_cobro_tipo, tarifa_unitaria
) VALUES
  ('GALPON-AGRICOLA-01', 'Galpón Agrícola Institucional N.° 01', 'SUZ26-011', 'COORD_PAGR', 1, TRUE, FALSE, 'CAMPANA', 500.00),
  ('RETROPROYECTOR-01', 'Retroproyector Institucional N.° 01', 'SUZ26-012', 'ADM', 1, FALSE, FALSE, 'DIA', 100.00),
  ('RETROPROYECTOR-02', 'Retroproyector Institucional N.° 02', 'SUZ26-012', 'ADM', 1, FALSE, FALSE, 'DIA', 100.00),
  ('AULA-101', 'Aula Institucional 101', 'SUZ26-013', 'ADM', 1, FALSE, TRUE, 'DIA', 150.00),
  ('AULA-102', 'Aula Institucional 102', 'SUZ26-013', 'ADM', 1, FALSE, TRUE, 'DIA', 150.00),
  ('CANCHA-FUTBOL-01', 'Cancha de Fútbol Institucional', 'SUZ26-014', 'ADM', 1, FALSE, FALSE, 'DIA', 100.00),
  ('AMB-ALIMENTACION-01', 'Ambiente de Servicio de Alimentación N.° 01', 'SUZ26-015', 'ADM', 1, TRUE, FALSE, 'PERIODO', 1000.00),
  ('AUDITORIO-PRINCIPAL', 'Auditorio Institucional Principal', 'SUZ26-016', 'ADM', 1, FALSE, TRUE, 'DIA', 300.00),
  ('LAB-COMP-01', 'Laboratorio de Cómputo N.° 01', 'SUZ26-017', 'TI', 1, FALSE, TRUE, 'HORA', 20.00),
  ('LAB-COMP-02', 'Laboratorio de Cómputo N.° 02', 'SUZ26-017', 'TI', 1, FALSE, TRUE, 'HORA', 20.00),
  ('ESPACIO-AMBULATORIO-01', 'Espacio Autorizado para Venta Ambulatoria N.° 01', 'SUZ26-018', 'ADM', 1, FALSE, FALSE, 'DIA', 20.00)
ON CONFLICT (codigo) DO NOTHING;

-- 10. Registrar tipo documental CONTRATO_ALQUILER y PAPELETA_ENTREGA en sigd_doc.tipo_documento si faltan
INSERT INTO sigd_doc.tipo_documento (codigo, nombre, vigente)
VALUES
  ('CONTRATO_ALQUILER', 'Contrato de Alquiler Institucional', TRUE),
  ('AUTORIZACION_ALQUILER', 'Autorización de Alquiler / Uso de Ambiente o Equipo', TRUE),
  ('PAPELETA_ENTREGA', 'Papeleta / Acta de Entrega y Conformidad', TRUE)
ON CONFLICT (codigo) DO UPDATE SET vigente = TRUE;
