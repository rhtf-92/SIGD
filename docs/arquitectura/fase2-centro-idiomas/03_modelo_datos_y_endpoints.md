# 03 — Modelo de Datos Parametrizable y Contratos de Endpoints

---

## 1. Principios del Modelo de Datos Corregido

1. **Sin áreas ficticias ni cargos rígidos asumidos:** Reutiliza `DIR` y `SDA` en `sigd_org.area` y extiende capacidades mediante `habilitacion_especialidad_idioma` sin imponer cambios en `sigd_org.cargo` como obligatorios hasta su aprobación institucional.
2. **Preservación total de `EXP-*` y `SOL-*`:** Ninguna tabla nueva exige convertir `SOL-*` en `EXP-*` por la fuerza; las tablas académicas y documentales admiten enlace a `expediente_id` (`sigd_tra.expediente`) **o** a `solicitud_dinamica_id` (`sigd_doc.solicitud_tramite_dinamico`).
3. **Relación opcional entre evaluación y certificado:** `sigd_doc.certificado_academico` tiene referencias `NULLABLE` tanto a `evaluacion_resultado` / `acta_evaluacion` como a `antecedente_academico`.
4. **Separación de Tesorería vs Académico vs Administrativo:** El recibo interno SIGD (`codigo_recibo = REC-*`) y la referencia externa de Boleta de Venta (`B/V` SUNAT, `comprobante_tributario_ref`) permanecen exclusivamente en `sigd_tra` / módulo financiero; los documentos administrativos y académicos viven en `sigd_doc` y el subesquema lógico `sigd_aca`.
5. **Catálogo reutilizable para todo el TUPA:** Se introduce `sigd_doc.tupa_documento_regla` para parametrizar por procedimiento TUPA si requiere evaluación, si permite antecedentes, si usa `V.º B.º`, qué documentos genera y qué reglas de firma aplica — sin codificar reglas fijas para un único trámite.
6. **Rigor PostgreSQL (`EXISTENTE` + `PROPUESTO`):** Índices obligatorios en toda clave foránea, migraciones incrementales aditivas con script `rollback/`, sin bloqueos exclusivos (`ACCESS EXCLUSIVE`) prolongados.

---

## 2. Núcleo Reutilizado Sin Duplicación (`EXISTENTE`)

- **`sigd_auth` (`IdentiCore`):** `persona`, `persona_natural`, `cuenta_usuario`, `vinculo_institucional`, `sesion_usuario`, `notificacion_casilla`, `auditoria_usuarios`.
- **`sigd_org` (`OrganiCore`):** `area` (`DIR`, `SDA`), `rol_sistema`, `perfil_operativo`, `permiso_sistema`, `habilitacion_institucional`, `facultad_despacho`, `asignacion_personal`, `asignacion_perfil_operativo`.
- **`sigd_tra` (`TramiCore` / Tesorería):** `expediente`, `tramite`, `orden_pago` (`codigo_recibo = REC-*`), `expediente_entrega_configuracion`, `entrega_enlace_temporal`, `entrega_registro_envio`, `ticket_recojo_presencial`.
- **`sigd_rut` (`RutaDoc`):** `estado_actual_expediente`, `movimiento_tramite` (WORM), `expediente_asignacion`, `expediente_observacion`, `workflow_*`.
- **`sigd_doc` (`DocuCore` / TUPA):** `tipo_documento`, `documento_adjunto`, `resolucion`, `proyecto_resolucion`, `firma_digital_documento`, `secuencia_anual_resolucion`, `tupa_procedimiento`, `tupa_requisito_documental`, `solicitud_tramite_dinamico`.

---

## 3. Extensiones Aditivas Propuestas (`PROPUESTO`)

### 3.1 Tesorería — Separación Explícita de Comprobante Tributario `B/V` (`PROPUESTO`)
- **En `sigd_tra.orden_pago` (ampliación opcional y no bloqueante):**
  - Mantener `codigo_recibo` (`REC-YYYY-NNNNNN`) claramente documentado como **constancia interna de cobro SIGD (no comprobante SUNAT)**.
  - Columnas opcionales `NULLABLE` (solo si el IESTP integra registro de comprobante SUNAT, `REQUIERE_TUPA_OFICIAL`):
    - `tipo_comprobante_externo` (`varchar(20) NULL`: `'BOLETA_VENTA' | 'NINGUNO'`)
    - `serie_numero_comprobante_externo` (`varchar(40) NULL`, ej. `B001-00001234`)
    - `comprobante_externo_emitido_en` (`timestamptz NULL`)
  - **Sin efecto bloqueante por defecto** mientras no se homologue la operación tributaria real.

### 3.2 OrganiCore — Capacidad por Idioma (`PROPUESTO`)
1. **`sigd_org.habilitacion_especialidad_idioma`**:
   - `id_especialidad_idioma` (`uuid PK`)
   - `id_habilitacion` (`uuid NOT NULL FK -> sigd_org.habilitacion_institucional`, **índice**)
   - `id_usuario` (`uuid NOT NULL FK -> sigd_auth.cuenta_usuario`, **índice**)
   - `idioma` (`varchar(30) CHECK IN ('INGLES', 'PORTUGUES', 'JAPONES')`)
   - `nivel_maximo` (`varchar(30) CHECK IN ('BASICO', 'INTERMEDIO', 'AVANZADO', 'SUFICIENCIA')`)
   - `capacidad_academica` (`varchar(30) CHECK IN ('EVALUADOR', 'COORDINADOR', 'JURADO')`)
   - `vigente` (`boolean DEFAULT true`), `vigente_desde`, `vigente_hasta`, `creado_en`, `creado_por`
   - Índice único parcial: `(id_usuario, idioma, capacidad_academica) WHERE vigente = true`.

### 3.3 Catálogo Parametrizable TUPA para Documentos y Reglas Académicas (`PROPUESTO`)
2. **Ampliación aditiva de `sigd_doc.tipo_documento`:**
   - Añadir códigos reutilizables transversales (hoy solo existen `SOL` e `INACT`):
     - `MEM` (*Memorándum*), `PRV` (*Proveído*), `INF_ACA` (*Informe Técnico/Académico*), `ACT_EVA` (*Acta de Evaluación*), `VB_ADM` (*Visto Bueno Administrativo Opcional*), `RD` (*Resolución Directoral*), `CERT_ACA` (*Certificado Académico*).
3. **`sigd_doc.tupa_documento_regla` (Catálogo reutilizable para TODOS los procedimientos TUPA):**
   - `id_regla` (`uuid PK`)
   - `id_procedimiento` (`uuid NOT NULL FK -> sigd_doc.tupa_procedimiento`, **índice**)
   - `codigo_tipo_documento` (`varchar(30) NOT NULL`, **índice**)
   - `modalidad_acreditacion` (`varchar(40) DEFAULT 'NO_APLICA'` — `'NO_APLICA' | 'SOLO_ANTECEDENTES' | 'EVALUACION_OBLIGATORIA' | 'ANTECEDENTE_O_EVALUACION'`)
   - `requiere_evaluacion_previa` (`boolean NOT NULL DEFAULT false`) *(en `p1-fila-06` inicia en `false`; en `p1-fila-09` aplica circuito evaluativo)*
   - `permite_reprogramacion` (`boolean NOT NULL DEFAULT false`) *(parametrizable; inactivo hasta regla académica)*
   - `max_reprogramaciones` (`smallint NULL`) *(null = sin automatismo; pendiente reglamento)*
   - `requiere_vb_previo` (`boolean NOT NULL DEFAULT false`) *(desvinculado de `B/V`; apagado por defecto hasta validación institucional)*
   - `es_obligatorio` (`boolean NOT NULL DEFAULT false`)
   - `firmantes_config` (`jsonb NOT NULL DEFAULT '[]'::jsonb`) *(define autoridades firmantes y tipo de firma cuando esté validado)*
   - `plantilla_codigo` (`varchar(60) NULL`) *(ej. `'CERT_IDIOMAS_INGLES_A4'`, `'CERT_MODULAR_A4'`, reutilizable)*
   - `origen_normativo` (`varchar(40) DEFAULT 'DISEÑO_SIGD_PARAMETRIZABLE'`).

### 3.4 Ciclo Académico Compatible con `EXP-*` y `SOL-*` (`sigd_aca`, `PROPUESTO`)
> Todas las entidades clave de `sigd_aca` aceptan `expediente_id UUID NULL` **o** `solicitud_dinamica_id UUID NULL` con restricción `CHECK (expediente_id IS NOT NULL OR solicitud_dinamica_id IS NOT NULL)` e índices parciales en ambas llaves foráneas. Así se preservan ambos flujos (`EXP-*` y `SOL-*`) sin migración forzada.

4. **`sigd_aca.evaluacion_programacion`**:
   - `evaluacion_id` (`uuid PK`), `codigo_programacion` (`varchar(32) UNIQUE`)
   - `expediente_id` (`uuid NULL FK -> sigd_tra.expediente`, **índice**), `solicitud_dinamica_id` (`uuid NULL FK -> sigd_doc.solicitud_tramite_dinamico`, **índice**)
   - `id_procedimiento` (`uuid NOT NULL FK -> sigd_doc.tupa_procedimiento`, **índice**), `idioma` (`varchar(30) NULL`)
   - `evaluador_usuario_id` (`uuid NOT NULL FK -> sigd_auth.cuenta_usuario`, **índice**), `evaluador_persona_id` (`uuid NOT NULL FK -> sigd_auth.persona`, **índice**)
   - `jurado_adicional_json` (`jsonb NULL`) *(opcional si se valida jurado colegiado en D7)*
   - `modalidad` (`varchar(20) CHECK IN ('PRESENCIAL', 'VIRTUAL')`), `fecha_evaluacion`, `hora_inicio`, `hora_fin`, `ambiente_o_enlace`
   - `estado` (`varchar(30) CHECK IN ('PROGRAMADA', 'CITADA', 'COMPLETADA', 'INASISTENCIA', 'REPROGRAMADA', 'CANCELADA')`) *(mapea Estados 1, 2, 5, 6)*
   - `intento_numero` (`smallint DEFAULT 1`), `evaluacion_origen_id` (`uuid NULL FK auto-referencia`)
   - Invariante: `evaluador_persona_id <> solicitante_persona_id`.

5. **`sigd_aca.evaluacion_citacion`**:
   - `citacion_id` (`uuid PK`), `evaluacion_id` (`uuid NOT NULL FK`, **índice**), `expediente_id` (`uuid NULL FK`), `solicitud_dinamica_id` (`uuid NULL FK`)
   - `canal` (`CASILLA_CUENTA | DIGITAL_EMAIL | PRESENCIAL`), `notificacion_casilla_id` (`uuid NULL`), `registro_envio_id` (`uuid NULL`), `estado_citacion`, `enviada_en`, `acusada_en`.

6. **`sigd_aca.evaluacion_resultado`**:
   - `resultado_id` (`uuid PK`), `evaluacion_id` (`uuid UNIQUE NOT NULL FK`, **índice**)
   - `expediente_id` (`uuid NULL FK`, **índice**), `solicitud_dinamica_id` (`uuid NULL FK`, **índice**)
   - `asistencia` (`varchar(20) CHECK IN ('ASISTIO', 'NO_ASISTIO', 'JUSTIFICADA')`)
   - `puntaje` (`numeric(5,2) NULL`), `escala` (`varchar(20) DEFAULT 'VIGESIMAL'`), `nivel_alcanzado` (`varchar(40) NULL`)
   - `resultado_final` (`varchar(35) CHECK IN ('APROBADO', 'DESAPROBADO', 'NO_EVALUADO_INASISTENCIA')`) *(mapea Estados 3, 4, 5)*
   - `observaciones`, `registrado_por`, `registrado_en`.

7. **`sigd_aca.antecedente_academico`**:
   - Genérico (no exclusivo de un solo idioma): registra la verificación de estudios o acta previa que sustenta un certificado sin requerir examen nuevo.
   - `antecedente_id` (`uuid PK`), `expediente_id` (`uuid NULL FK`, **índice**), `solicitud_dinamica_id` (`uuid NULL FK`, **índice**)
   - `origen_tipo` (`'CURSO_INSTITUCIONAL' | 'EXAMEN_SUFICIENCIA_PREVIO' | 'CONVALIDACION_O_REGISTRO_HISTORICO'`)
   - `resultado_evaluacion_previo_id` (`uuid NULL FK -> sigd_aca.evaluacion_resultado`, **índice**) *(enlaza opcionalmente un examen previo aprobado en `p1-fila-09`)*
   - `acta_referencia_codigo` (`varchar(60) NULL`), `idioma_o_especialidad` (`varchar(50)`), `nivel_acreditado` (`varchar(40)`), `nota_registrada` (`varchar(20) NULL`)
   - `verificado_conforme` (`boolean`), `observacion`, `verificado_por`, `verificado_en`.

8. **`sigd_aca.acta_evaluacion`**:
   - `acta_id` (`uuid PK`), `numero_acta` (`varchar(40) UNIQUE`), `evaluacion_id` (`uuid NOT NULL FK`, **índice**)
   - `expediente_id` (`uuid NULL FK`, **índice**), `solicitud_dinamica_id` (`uuid NULL FK`, **índice**)
   - `documento_adjunto_id` (`uuid NOT NULL FK -> sigd_doc.documento_adjunto`, **índice**), `sha256` (`char(64) NOT NULL`), `cvd` (`varchar(40) NULL`)
   - `estado` (`'ABIERTA' | 'REGISTRADA' | 'SUSCRITA' | 'RECTIFICADA'`), `suscrita_por`, `suscrita_en`.

9. **`sigd_aca.informe_tecnico_academico`**:
   - `informe_id` (`uuid PK`), `numero_informe` (`varchar(40) UNIQUE`)
   - `expediente_id` (`uuid NULL FK`, **índice**), `solicitud_dinamica_id` (`uuid NULL FK`, **índice**)
   - `acta_id` (`uuid NULL FK -> sigd_aca.acta_evaluacion`, **índice**), `antecedente_id` (`uuid NULL FK -> sigd_aca.antecedente_academico`, **índice**)
   - `conclusion` (`'FAVORABLE' | 'DESFAVORABLE' | 'OBSERVADO'`), `documento_adjunto_id` (`uuid NOT NULL FK -> sigd_doc.documento_adjunto`, **índice**), `sha256` (`char(64) NOT NULL`)
   - `estado` (`'BORRADOR' | 'EMITIDO' | 'OBSERVADO_INTERNO' | 'APROBADO_SIN_VB' | 'CONFORME_VB'`) *(mapea Estado 7; `APROBADO_SIN_VB` permite operar sin bloqueo mientras `requiere_vb_previo = false`)*
   - `emitido_por`, `emitido_en`, `vb_usuario_id` (`uuid NULL`), `vb_en` (`timestamptz NULL`), `vb_observacion` (`text NULL`).

### 3.5 Documentos Administrativos Internos y Certificados Reutilizables (`sigd_doc`, `PROPUESTO`)
10. **`sigd_doc.documento_interno`** (para `MEM`, `PRV` PDF opcional, `VB` opcional — transversal a cualquier trámite TUPA):
    - `doc_interno_id` (`uuid PK`), `codigo_tipo` (`'MEM' | 'PRV' | 'VB_ADM'`), `numero_documento` (`varchar(45) UNIQUE`)
    - `expediente_id` (`uuid NULL FK`, **índice**), `solicitud_dinamica_id` (`uuid NULL FK`, **índice**)
    - `area_emisora_id` (`uuid NOT NULL FK -> sigd_org.area`), `area_receptora_id` (`uuid NULL FK -> sigd_org.area`)
    - `documento_adjunto_id` (`uuid NULL FK -> sigd_doc.documento_adjunto`), `sha256` (`char(64) NULL`)
    - `estado` (`'BORRADOR' | 'EMITIDO' | 'RECEPCIONADO' | 'ANULADO'`), `emitido_por`, `emitido_en`.

11. **`sigd_doc.certificado_academico`** (genérico para certificados TUPA, incluido `p1-fila-06`):
    - `certificado_id` (`uuid PK`), `codigo_certificado` (`varchar(45) UNIQUE`)
    - `id_procedimiento` (`uuid NOT NULL FK -> sigd_doc.tupa_procedimiento`, **índice**), `titular_persona_id` (`uuid NOT NULL FK -> sigd_auth.persona`, **índice**)
    - **Vínculos opcionales al origen:** `expediente_id` (`uuid NULL FK`, **índice**), `solicitud_dinamica_id` (`uuid NULL FK`, **índice**), `resolucion_id` (`uuid NULL FK -> sigd_doc.resolucion`, **índice**), `evaluacion_resultado_id` (`uuid NULL FK -> sigd_aca.evaluacion_resultado`, **índice**), `acta_id` (`uuid NULL FK -> sigd_aca.acta_evaluacion`, **índice**), `antecedente_id` (`uuid NULL FK -> sigd_aca.antecedente_academico`, **índice**)
    - `categoria_academica` (`varchar(40)` — ej. `'IDIOMAS' | 'MODULAR' | 'OTRO'`), `detalle_academico_json` (`jsonb`) *(idioma, nivel, horas, modalidad, libro/folio si aplica)*
    - `documento_adjunto_id` (`uuid NULL FK -> sigd_doc.documento_adjunto`), `sha256` (`char(64) NULL`), `cvd` (`varchar(40) UNIQUE NULL`)
    - `estado_documento` (`'PROYECTADO' | 'EN_FIRMA' | 'DISPONIBLE' | 'ENTREGADO' | 'ANULADO'`) *(mapea Estados 9 y 10 solo tras verificar `HeadObject` MinIO + SHA-256)*.

---

## 4. Contratos de Endpoints Propuestos (`/api/v1`)

> **Condición habilitante:** Todos los endpoints nuevos requieren **Etapa 0 cerrada** (`authGuard` + `validarEstadoSesionJwt` + contexto `INSTITUCIONAL` + validación de custodia/`id_persona` + anti-autoatención). Soportan operar sobre `:expedienteId` (`EXP-*`) o `:solicitudId` (`SOL-*`) mediante un identificador tipado `{ tipoReferencia: 'EXPEDIENTE' | 'SOLICITUD_DINAMICA', referenciaId }`.

| Grupo | Método y Ruta (`PROPUESTO`) | Capacidad / Ámbito | Propósito y Comportamiento Seguro |
|---|---|---|---|
| **Configuración TUPA Documental** | `GET /api/v1/tupa/procedimientos/:codigoRef/reglas-documentales` y `PUT /api/v1/admin/tupa/reglas-documentales/:idProcedimiento` | Lectura pública autenticada / Escritura `SUPERADMINISTRADOR` o `ADMINISTRADOR` TUPA | Expone y parametriza por procedimiento TUPA si requiere evaluación, antecedentes, V.º B.º opcional, documentos aplicables y firmas (reutilizable para los 72 procedimientos). |
| **Capacidad por Idioma (`OrganiCore`)** | `GET /api/v1/academico/especialistas?idioma=INGLES` y `PUT /api/v1/admin/habilitaciones/:id/especialidades-idioma` | Consulta operadores `SDA`/`DIR`; edición Admin/Superadmin | Lista personal activo en `SDA` habilitado en el idioma requerido, excluyendo al solicitante del trámite. |
| **Antecedentes (sin examen obligatorio)** | `POST /api/v1/academico/tramites/:tipo/:id/antecedentes` | Operador asignado en `SDA` | Registra acreditación por estudios previos o examen anterior aprobado (p. ej. `p1-fila-06`). |
| **Evaluación, Citación y Asistencia** | `POST /api/v1/academico/tramites/:tipo/:id/evaluaciones`, `/citar`, `/registrar-asistencia`, `/reprogramar` | Operador/Coordinador habilitado en `SDA` | Solo disponible si el procedimiento admite/configura evaluación (`p1-fila-09` o parametrizado). `reprogramar` bloqueado mientras `permite_reprogramacion = false`. |
| **Calificación y Acta** | `POST /api/v1/academico/evaluaciones/:evalId/resultado-y-acta` | Evaluador asignado (y jurado si aplica) | Registra `APROBADO` / `DESAPROBADO` / `NO_EVALUADO_INASISTENCIA` y genera Acta (`ACT-*`) PDF + SHA-256 en MinIO cuando hubo evaluación. |
| **Informe Técnico/Académico** | `POST /api/v1/academico/tramites/:tipo/:id/informes` | Operador asignado en `SDA` | Genera `INF-*` PDF A4 + SHA-256 enlazando antecedentes o acta; marca **Informe emitido**. |
| **Visto Bueno Opcional** | `POST /api/v1/academico/tramites/:tipo/:id/visto-bueno` | Responsable revisor en `SDA` | Solo exigible cuando `requiere_vb_previo = true` en `tupa_documento_regla`. Independiente de `B/V`. |
| **Documentos Internos** | `POST /api/v1/documentos-internos/memorandum` y `/proveido-pdf` | Titular/operador con custodia (`DIR`/`SDA`) | Genera `MEM-*` o `PRV-*` PDF opcional reutilizable transversalmente para todo trámite TUPA. |
| **Certificado Académico** | `POST /api/v1/certificados-academicos/emitir` | Autoridad habilitada según `firmantes_config` | Genera `CERT-*` PDF + SHA-256 + CVD (sin exigir examen si vino por antecedentes); pasa a `DISPONIBLE` únicamente tras `HeadObject` en MinIO y habilita entrega (`Casilla`/`SMTP`/`Ticket presencial`). |
| **Estado Académico-Documental Unificado** | `GET /api/v1/academico/tramites/:tipo/:id/resumen` | Operador con acceso o ciudadano titular (vista minimizada) | Devuelve claramente los 11 momentos diferenciados (evaluación, asistencia, informe, resolución, disponibilidad MinIO, entrega y archivo) sin exponer PII ajena. |
