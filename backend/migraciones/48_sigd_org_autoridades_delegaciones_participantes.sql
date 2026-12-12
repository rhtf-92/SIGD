-- Migración 48: IMP-03 Autoridades Validadoras de Vínculos, Delegaciones de Facultades y Participantes Temporales
-- Estado: PREPARADA PARA AUTORIZACIÓN — NO APLICAR SIN AUTORIZACIÓN EXPRESA.
-- Reutiliza M41 (vinculo_institucional), M45/M46 (area, cargo, asignacion_personal, unidad_responsable, unidad_encargatura) y M47 (token_version).
-- NO concede IDENTIDAD_VINCULO_VALIDAR a roles genéricos (ADMINISTRADOR, DIRECTOR, SECRETARIO, COORDINADOR_AREA).
-- NO activa SIGD_IDENTIDAD_MODELO_ACTIVO ni aplica M42.

-- Control transaccional gestionado atómicamente por el runner oficial (backend/src/db/migrate.ts).

-- 1. Permiso específico de validación de vínculos institucionales (ámbito AREA, nunca global por defecto)
INSERT INTO sigd_org.permiso_sistema (codigo, nombre, ambito, descripcion, vigente)
VALUES (
  'IDENTIDAD_VINCULO_VALIDAR',
  'Validar Vínculos Institucionales',
  'AREA',
  'Facultad institucional delimitada por ámbito para validar, activar, suspender o cesar vínculos institucionales (M41). Prohibida para administradores técnicos.',
  TRUE
)
ON CONFLICT (codigo) DO NOTHING;

-- 2. Capacidades acotadas de validación de vínculos por competencia (sin otorgar ADMIN_USUARIOS ni roles globales)
INSERT INTO sigd_org.capacidad_sistema (codigo, nombre, descripcion, ambito_requerido, vigente)
VALUES
  (
    'VALIDADOR_VINCULOS_ACADEMICOS',
    'Validador de Vínculos Académicos (Estudiantes)',
    'Capacidad acotada al ámbito de Secretaría Académica para validar vínculos de tipo ESTUDIANTE.',
    'AREA',
    TRUE
  ),
  (
    'VALIDADOR_VINCULOS_LABORALES',
    'Validador de Vínculos Laborales (Docentes y Administrativos)',
    'Capacidad acotada al ámbito de Personal/Administración para validar vínculos de docentes y administrativos.',
    'AREA',
    TRUE
  ),
  (
    'VALIDADOR_VINCULOS_DIRECTIVOS',
    'Validador de Vínculos Directivos',
    'Capacidad acotada a autoridad competente para validar vínculos de tipo DIRECTIVO.',
    'AREA',
    TRUE
  )
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO sigd_org.capacidad_permiso (id_capacidad, permiso_id)
SELECT cs.id_capacidad, p.permiso_id
  FROM sigd_org.capacidad_sistema cs
  JOIN sigd_org.permiso_sistema p ON p.codigo = 'IDENTIDAD_VINCULO_VALIDAR'
 WHERE cs.codigo IN (
   'VALIDADOR_VINCULOS_ACADEMICOS',
   'VALIDADOR_VINCULOS_LABORALES',
   'VALIDADOR_VINCULOS_DIRECTIVOS'
 )
ON CONFLICT DO NOTHING;

-- 3. IMP-03D: Delegación de facultades concretas (no equivale a ocupar el cargo del titular; no subdelegable)
CREATE TABLE IF NOT EXISTS sigd_org.delegacion_facultad (
  delegacion_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id          uuid NOT NULL REFERENCES sigd_org.institucion(institucion_id),
  autoridad_delegante_id  uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  usuario_delegado_id     uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  area_id                 uuid REFERENCES sigd_org.area(area_id),
  codigo_facultad         varchar(80) NOT NULL,
  alcance                 varchar(20) NOT NULL DEFAULT 'AREA' CHECK (alcance IN ('AREA', 'EXPEDIENTE', 'UNIDAD')),
  expediente_id           uuid,
  documento_sustento      varchar(160) NOT NULL,
  motivo                  varchar(500) NOT NULL,
  no_subdelegable         boolean NOT NULL DEFAULT TRUE,
  vigente_desde           timestamptz NOT NULL DEFAULT now(),
  vigente_hasta           timestamptz NOT NULL,
  estado                  varchar(20) NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('PROGRAMADA', 'VIGENTE', 'FINALIZADA', 'REVOCADA')),
  revocado_en             timestamptz,
  revocado_por            uuid REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  motivo_revocacion       varchar(500),
  registrado_por          uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  creado_en               timestamptz NOT NULL DEFAULT now(),
  actualizado_en          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_delegacion_fechas CHECK (vigente_hasta > vigente_desde),
  CONSTRAINT chk_delegacion_no_auto CHECK (autoridad_delegante_id <> usuario_delegado_id)
);

CREATE INDEX IF NOT EXISTS idx_delegacion_facultad_delegado_vigente
  ON sigd_org.delegacion_facultad (usuario_delegado_id, institucion_id, vigente_desde, vigente_hasta)
  WHERE revocado_en IS NULL;

-- 4. IMP-03E: Participantes temporales (Evaluadores, Jurados, Comisiones, Asesores, Supervisores)
CREATE TABLE IF NOT EXISTS sigd_org.participante_temporal (
  participante_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institucion_id          uuid NOT NULL REFERENCES sigd_org.institucion(institucion_id),
  expediente_id           uuid NOT NULL,
  area_id                 uuid REFERENCES sigd_org.area(area_id),
  id_usuario              uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  id_persona              uuid REFERENCES sigd_auth.persona(id_persona),
  tipo_participacion      varchar(30) NOT NULL CHECK (tipo_participacion IN ('EVALUADOR', 'JURADO', 'COMISION', 'ASESOR', 'SUPERVISOR', 'OTRO')),
  facultad_alcance        varchar(120) NOT NULL,
  documento_sustento      varchar(160) NOT NULL,
  observaciones           varchar(500),
  autoridad_designante_id uuid NOT NULL REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  vigente_desde           timestamptz NOT NULL DEFAULT now(),
  vigente_hasta           timestamptz,
  estado                  varchar(20) NOT NULL DEFAULT 'VIGENTE' CHECK (estado IN ('PROGRAMADA', 'VIGENTE', 'FINALIZADA', 'REVOCADA')),
  revocado_en             timestamptz,
  revocado_por            uuid REFERENCES sigd_auth.cuenta_usuario(id_usuario),
  motivo_revocacion       varchar(500),
  creado_en               timestamptz NOT NULL DEFAULT now(),
  actualizado_en          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_participante_fechas CHECK (vigente_hasta IS NULL OR vigente_hasta > vigente_desde)
);

CREATE INDEX IF NOT EXISTS idx_participante_temporal_exp_usuario
  ON sigd_org.participante_temporal (expediente_id, id_usuario)
  WHERE revocado_en IS NULL;

CREATE INDEX IF NOT EXISTS idx_participante_temporal_usuario_vigencia
  ON sigd_org.participante_temporal (id_usuario, vigente_desde, vigente_hasta)
  WHERE revocado_en IS NULL;
