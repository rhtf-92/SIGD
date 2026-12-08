# 03 — Modelo de Enrutamiento Configurable, Casos de Prueba y Seguridad

---

## 1. Principio Arquitectónico: Reutilizar la FSM Única de RutaDoc

Se **prohíbe crear una máquina de estados (FSM) distinta por cada programa de estudios o por cada uno de los 72 procedimientos**. La FSM de `sigd_rut.estado_tramite` permanece única e inmutable:

- `REGISTRADO` → `EN_CALIFICACION` / `OBSERVADO` / `SUBSANADO` → `DERIVADO` → `RECEPCIONADO` → `EN_REVISION` → `EN_FIRMA` → `RESUELTO` → `ARCHIVADO` (estado terminal).

Lo que se versiona y parametriza por procedimiento TUPA en `sigd_rut.workflow_definicion` / `workflow_version` / `workflow_procedimiento_config` (y sus futuras extensiones tras cerrar SEG-03) es el **plan de etapas operativas**, nunca las transiciones base de la FSM ni expedientes históricos ya emitidos.

### 1.1 Separación de Conceptos Operativos en el Flujo

| Concepto | Entidad / Tabla Base en SIGD | Responsabilidad Diferenciada |
|---|---|---|
| **Custodia del expediente** | `sigd_rut.estado_actual_expediente` (`area_actual_id`, `estado_custodia`, `usuario_custodia_id`) | Qué unidad orgánica (`DIR` o `SDA`) detenta formalmente el expediente y si está `EN_TRANSITO` o `RECIBIDO`. |
| **Responsable de la tarea** | `workflow_version.pasos` + `perfilRequerido` | Qué perfil funcional debe ejecutar la etapa actual del circuito (`GESTOR_RECEPCION_DOCUMENTAL`, `GESTOR_TESORERIA`, `GESTOR_AREA_ACADEMICA`, `GESTOR_ADMINISTRATIVO`, `APROBADOR_DIRECCION`, etc.). |
| **Coordinación académica** | Propuesto sobre `habilitacion_institucional` + `programa_estudio_id` (bajo `SDA`) | Organización académica del programa/especialidad: proponer/asignar especialista o jurado, validar antecedentes o programar evaluaciones cuando aplique al trámite (nunca en devoluciones administrativas ni Tesorería). |
| **Asignación individual** | `sigd_rut.expediente_asignacion` | Asignación nominal de un expediente recibido en `SDA`/`DIR` a un especialista o secretario específico, limpiándose al derivar fuera de la unidad (Fase 1). |
| **Actuaciones dentro del área** | `sigd_rut.accion_tramite`, `expediente_observacion`, futuras actas/informes académicos | Revisión técnica, validación de antecedentes, dictámenes, evaluaciones o proyección documental sin cambiar aún la custodia entre `SDA` y `DIR`. |
| **Derivación formal entre áreas** | `sigd_rut.movimiento_tramite` (particionada WORM) | Traslado oficial con trazabilidad fecha/hora/origen/destino entre `DIR` y `SDA` (requiere recepción explícita en destino y actualización de custodia). |
| **Revisión y aprobación** | Etapa `EN_FIRMA` / DocuCore (`SEG-02`) | Verificación final de proyecto resolutivo o constancia por la autoridad resolutiva configurada (`DIR` o `SDA`). |
| **Documento final** | `sigd_doc.resolucion` / `sigd_doc.firma_digital_documento` / entrega (`casilla`, `SMTP`, `ticket_recojo_presencial`) | Documento firmado, foliado y puesto a disposición mediante canal autorizado. |

---

## 2. Casos de Prueba Representativos (Sin Inventar Notas, Firmantes ni Plazos)

> **Estado de ejecución:** Especificación lista para implementarse en Etapa 2 una vez cerrado `SEG-03` y confirmadas las reglas académicas pendientes (`PENDIENTE_DE_VALIDACION`). Ningún caso inventa notas mínimas aprobatorias, plazos no respaldados por TUPA ni firmantes no confirmados.

| Caso | Procedimiento | Flujo Parametrizado Verificable | Validaciones de Competencia, Seguridad y No Asunción |
|---|---|---|---|
| **A. Certificado de estudios de DSI** | `p4-fila-06` (*Certificado de Estudios Superiores (6 Semestres)*, `S/ 124.00`, `15` días, `WF_TUPA_DOC_SDA_DIR`) | 1. Radicación digital/presencial (`DIR` Mesa de Partes, asociado a programa `DSI`).<br>2. Confirmación pago `S/ 124.00` en Tesorería (`DIR`).<br>3. Derivación `DIR -> SDA`.<br>4. Actuación de **Secretaría Académica** (`SDA` / función registral): verificación de antecedentes académicos y proyección documental.<br>5. Elevación `SDA -> DIR` (`EN_FIRMA`) para emisión y suscripción por autoridad competente (`DIR`, confirmada en M46/M50) → `RESUELTO` → entrega digital/presencial. | - El coordinador de DSI **no** reemplaza a Secretaría Académica ni firma por Dirección General.<br>- Un especialista de otro programa (ej. Contabilidad) **no** accede a actuaciones reservadas a `DSI`. |
| **B. Examen de suficiencia de Inglés** | `p1-fila-09` (*Examen de Suficiencia de Inglés y/o Portugués*, `S/ 300.00`, `SERVICIO_ACADEMICO` `SOL-*` actualmente **SIN_RUTA** en `workflow_procedimiento_config`) | 1. Solicitud `SOL-*` + pago confirmado en Tesorería (`DIR`, sin confundir `B/V` con `V.º B.º`).<br>2. Recepción académica en `SDA` (función **Centro de Idiomas**, idioma `INGLES`).<br>3. Asignación de **evaluador habilitado en especialidad `INGLES`** (nunca por el mero vínculo `DOCENTE`, ni habilitado automáticamente en `PORTUGUES`).<br>4. Programación de examen, registro de asistencia, calificación e informe técnico/acta hacia `SDA`. | - **Sin nota aprobatoria inventada:** la escala y umbral mínimo quedan parametrizables/pendientes de reglamento oficial.<br>- Bloqueo de autoatención (`evaluador_persona_id <> solicitante_id`).<br>- Decisión pendiente de promoción `SOL-*` → `EXP-*`. |
| **C. Titulación profesional técnica (Contabilidad o DSI)** | `p4-fila-03`/`04` (`SOL-*` evaluación) + `p4-fila-05` (*Expedición de Título*, `S/ 105.00`, `30` días, `WF_TUPA_DOC_SDA_DIR`) + `p4-fila-02` (*Constancia No Adeudar*, `WF_TUPA_DOC_DIR_DIR`) | 1. Asociación explícita a **Contabilidad (`CONT`)** o **DSI (`DSI`)** y selección de modalidad de titulación (`p4-fila-03` TAP o `p4-fila-04` ESP).<br>2. Validación de requisitos y pago en Tesorería (`DIR`).<br>3. Actuación académica en `SDA` (Secretaría/Coordinación del programa + designación de jurado habilitado para ese programa sin conflicto de interés).<br>4. Emisión de informe/acta y elevación a `DIR` (autoridad competente resolutiva `p4-fila-05`). | - No generar título oficial en Etapa 1.<br>- No asignar jurado ni aprobar titulación con usuarios revocados o sin habilitación vigente en el programa (`CONT`/`DSI`).<br>- Acto final solo suscrito por autoridad habilitada en `DIR`. |
| **D. Solicitud de devolución** | Módulo `sigd_tra.solicitud_devolucion` (`tesoreria.router.ts`) | 1. Solicitud vinculada a orden de pago confirmada (`REC-*`).<br>2. Revisión y autorización por `AUTORIZADOR_DEVOLUCION` (`DIR`).<br>3. Ejecución de reembolso por `GESTOR_TESORERIA` (`DIR`).<br>*(Diferenciado explícitamente de `p5-fila-11` "Devolución de Expediente" `WF_TUPA_DOC_SDA_SDA`).* | - **Cero intervención** de coordinador académico ni de `SDA`.<br>- Coordinador o especialista académico recibe `403` en rutas de autorización/desembolso de Tesorería.<br>- Tras cierre SEG-03, usuario de Tesorería con `token_version` o habilitación revocada recibe `401`/`403`. |

---

## 3. Controles Obligatorios de Seguridad e Integridad para Etapa 2

1. **Prerrequisito SEG-03 cerrado:** Todo endpoint nuevo o existente (incluidos Tesorería, Organigrama/Programas, Casilla y Workflows) debe validar en vivo JWT vigente, `estado_cuenta = 'ACTIVA'`, `token_version` exacto y `habilitacion_institucional` vigente.
2. **Contexto `INSTITUCIONAL` estricto:** Rechazar contexto `PERSONAL` con `403`, sin aceptar escalación por cabecera `x-contexto-operacion`.
3. **Alcance de área, programa y especialidad:** Verificar simultáneamente área (`DIR`/`SDA`), rol, perfil operativo, `programa_estudio_id` y `especialidad` dentro de `habilitacion_institucional`.
4. **Custodia y documento:** Solo quien ostenta custodia válida (`estado_custodia = 'RECIBIDO'` + asignación vigente cuando corresponda) puede actuar/derivar; toda descarga/consulta de documento respeta BOLA (`idPersona` y titularidad).
5. **Auditoría, WORM y versionado:** Cambios de catálogo de programas, habilitaciones, asignaciones y versiones de workflow registran bitácora inmutable compatible con triggers WORM (`sigd_audit.bitacora_auditoria` y `sigd_org.habilitacion_auditoria`), sin reescribir `expediente` ni `workflow_instancia` históricos ya iniciados bajo versiones previas.
