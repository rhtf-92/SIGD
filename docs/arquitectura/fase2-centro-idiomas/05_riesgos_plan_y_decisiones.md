# 05 — Seguridad (Etapa 0), Plan por Etapas y Matriz Clasificada de Decisiones (`D1`–`D10`)

---

## 1. Conservación Obligatoria de Seguridad Previa (Etapa 0 Bloqueante)

> **Regla estricta:** La Fase 2 (Centro de Idiomas y catálogo documental TUPA) **NO** debe exponer ningún endpoint institucional nuevo en producción sin completar antes la **Etapa 0 — Hardening y Cierre de Brechas Críticas**, conservando íntegramente los hallazgos verificados de la auditoría multiagente previa:

| ID | Hallazgo Confirmado en Repositorio (`EXISTENTE`) | Riesgo Directo sobre Fase 2 | Acción Requerida en Etapa 0 |
|---|---|---|---|
| **SEG-01 (Crítico)** | `backend/src/referencia/expediente.router.ts` mantiene rutas montadas sin autenticación y con bypass para `ADMINISTRADOR` y FSM. | Permite evadir secuencias de custodia, informes, actas y firma. | Retirar su montaje de `backend/src/app.ts` o restringirlo estrictamente fuera de ejecución operativa normal. |
| **SEG-02 (Crítico)** | `backend/src/domains/docucore/docucore.router.ts`, `resoluciones.controller.ts` y `firma.controller.ts` carecen de guardias JWT/RBAC internos en sus rutas. | Cualquier sujeto podría proyectar resoluciones/certificados o invocar `/invocar-refirma` sin custodia. | Aplicar `authGuard` + `validarEstadoSesionJwt` + contexto `INSTITUCIONAL` + verificación de rol/custodia en todo `DocuCore`. |
| **SEG-03 (Alto)** | `AuthorizationService` (`backend/src/core/auth/authorization.service.ts`) mezcla `rolesDeclarados` del JWT sin revalidar siempre `habilitacion_institucional`; `auth.guard.ts`, `tesoreria.router.ts`, `casilla.router.ts`, `storage.router.ts` y rutas de `tramicore` no aplican uniformemente `session-revocation.guard.ts`. | Un trabajador o evaluador con habilitación revocada (`token_version`) podría retener acceso residual. | Centralizar `validarEstadoSesionJwt` y revalidación de `habilitacion_institucional` vigente como guardia estándar de routers autenticados. |
| **SEG-04 (Alto)** | `PUT /admin/usuarios/:id` (`usuariosAdmin.service.ts`) no valida `areasPermitidas` ni sincroniza `habilitacion_institucional`; `POST /auth/refresh` (`auth.router.ts`) fuerza contexto `INSTITUCIONAL`. | Escalación de áreas o mezcla de contextos `PERSONAL`/`INSTITUCIONAL` en docentes con doble rol. | Corregir sincronización en `usuariosAdmin.service.ts` y preservar el `ctx` original emitido en `/auth/refresh`. |
| **SEG-05 (Alto)** | `resoluciones.service.ts` escribe PDF previo sin firma en `firmados/`; faltan validaciones puntuales de `HeadObject` en entrega presencial/ticket (`entregaExterna.service.ts`). | Exposición de certificado o resolución marcada como firmada/disponible sin PDF real verificado en MinIO. | Escribir en `firmados/` solo al confirmar firma real y exigir `HeadObject` + `sha256` antes de habilitar descarga/ticket (**Documento disponible**). |
| **SEG-06 (Alto/Medio)** | `frontend/src/pages/tramite/EntregaSeguraPage.tsx` (captura de error vía `err?.response?.status` en lugar de `ApiHttpError`), `despachador-notificaciones.ts` sin `proximo_intento_en`, y enlaces previos no revocados al cambiar modalidad. | Errores opacos al ciudadano y reenvíos duplicados de citaciones/entregas SMTP. | Corregir manejo `ApiHttpError`, añadir backoff `proximo_intento_en` en Outbox y revocar enlaces previos al cambiar modalidad. |

---

## 2. Plan Concreto para Comenzar la Etapa 0 de Seguridad (Listo para Ejecución)

Este plan define los pasos exactos, archivos verificados y pruebas objetivo para iniciar inmediatamente la **Etapa 0**, sin depender de decisiones pendientes (`D1`–`D10`):

### Paso 0.1 — Desmonte de Rutas de Referencia Sin Auth (`SEG-01`)
- **Archivos:** `backend/src/app.ts`, `backend/src/referencia/expediente.router.ts`.
- **Acción:** Auditar en `app.ts` el montaje de rutas de `referencia/` y remover el montaje en aplicación normal (dejando solo bajo bandera explícita de suite histórica si algún test heredado lo exige, o eliminando el bypass en `app.ts`).
- **Verificación:** Petición HTTP sin token a cualquier endpoint de `referencia/` debe responder `404`/`401` (nunca `200`).

### Paso 0.2 — Blindaje Completo de `DocuCore` (`SEG-02`)
- **Archivos:** `backend/src/domains/docucore/docucore.router.ts`, `backend/src/domains/docucore/resoluciones.controller.ts`, `backend/src/domains/docucore/firma.controller.ts`, `backend/src/core/auth/auth.guard.ts`, `backend/src/core/auth/session-revocation.guard.ts`.
- **Acción:** Anteponer cadena de middlewares (`autenticarJwt`, `validarEstadoSesionJwt`, `requerirContexto('INSTITUCIONAL')`, verificación RBAC y custodia/área del expediente) en todas las rutas de `docucore.router.ts`, `/proyectar`, `/generar-acto` e `/invocar-refirma` (manteniendo únicamente `/callback-refirma` o webhook externo con verificación criptográfica/firma de callback si corresponde).
- **Verificación:** Pruebas de integración validando `401` sin JWT, `403` con contexto `PERSONAL` o usuario sin custodia/permiso `FIRMA_FIRMAR` / proyección.

### Paso 0.3 — Revocación Uniforme y Revalidación de Habilitación (`SEG-03` y `SEG-04`)
- **Archivos:** `backend/src/core/auth/auth.guard.ts`, `backend/src/core/auth/authorization.service.ts`, `backend/src/core/auth/session-revocation.guard.ts`, `backend/src/domains/tesoreria/tesoreria.router.ts`, `backend/src/domains/identicore/casilla.router.ts`, `backend/src/core/storage/storage.router.ts`, `backend/src/domains/identicore/auth.router.ts`, `backend/src/domains/organicore/usuariosAdmin.service.ts`.
- **Acción:**
  1. Integrar verificación de `token_version` / `habilitacion_institucional` activa en la cadena base del middleware autenticado (evitando olvidos por router).
  2. Hacer que `AuthorizationService` revalide vigencia real en BD antes de autorizar acciones institucionales críticas.
  3. Validar `areasPermitidas` y sincronizar `habilitacion_institucional` en `PUT /admin/usuarios/:id`.
  4. Preservar `ctx` original (`PERSONAL` o `INSTITUCIONAL`) en `POST /auth/refresh`.
- **Verificación:** Suites existentes `permisos-capacidades-coherencia`, `cierre-ticket-y-privilegios-a-s` y pruebas de revocación `tv+1` + doble contexto en `refresh`.

### Paso 0.4 — Integridad de Archivos Firmados en MinIO y Entrega (`SEG-05` y `SEG-06`)
- **Archivos:** `backend/src/domains/docucore/resoluciones.service.ts`, `backend/src/domains/tramicore/entregaExterna.service.ts`, `backend/src/audit/despachador-notificaciones.ts`, `frontend/src/pages/tramite/EntregaSeguraPage.tsx`.
- **Acción:**
  1. Retirar en `resoluciones.service.ts` la escritura en prefijo `firmados/` durante la generación de borrador previo a la firma efectiva.
  2. Exigir `HeadObject` físico en MinIO + coherencia de `sha256` antes de emitir enlace seguro o ticket presencial en `entregaExterna.service.ts`, revocando enlaces activos previos al cambiar modalidad.
  3. Añadir columna/soporte aditivo (si hace falta migración controlada + rollback) o lógica `proximo_intento_en` en Outbox (`despachador-notificaciones.ts`).
  4. Corregir detección de error HTTP en `EntregaSeguraPage.tsx` usando `ApiHttpError` (`err.status`).
- **Verificación:** Pruebas `entrega-segura-db-minio`, `entrega-smtp-presencial-e2e`, `EntregaResultadoCiudadano.test.tsx`.

---

## 3. Plan Incremental Posterior (Etapas 1 a 4 — Parametrizables)

| Etapa | Alcance | Regla de Habilitación |
|---|---|---|
| **Etapa 0** *(Inmediata)* | Hardening completo (`SEG-01` a `SEG-06`) y pruebas de regresión de seguridad. | **Lista para iniciar sin inventar reglas.** |
| **Etapa 1** | Extensión aditiva en `OrganiCore` (`habilitacion_especialidad_idioma`), ampliación genérica de `sigd_doc.tipo_documento` y catálogo `sigd_doc.tupa_documento_regla` reusable para los 72 procedimientos (con `requiere_vb_previo = false` y `requiere_evaluacion_previa = false` por defecto en `p1-fila-06`). | Parte estructural (`DECISION_TECNICA_PROPUESTA`) implementable en modo parametrizable; activación obligatoria de requisitos espera `REQUIERE_TUPA_OFICIAL`. |
| **Etapa 2** | Subesquema `sigd_aca` compatible con `expediente_id` (`EXP-*`) **y** `solicitud_dinamica_id` (`SOL-*`): programación, citación, asistencia/inasistencia, calificación y verificación de antecedentes opcionales, **sin** vencimientos ni reprogramación automática por defecto. | Infraestructura neutra; políticas de nota mínima, jurado y reprogramación dependen de `D6`, `D7`, `D9`. |
| **Etapa 3** | Generación documental A4 transversal (`MEM`, `PRV` PDF opcional, `ACT_EVA`, `INF_ACA`, `CERT_ACA` con enlace opcional a evaluación/antecedente + SHA-256 + CVD y `HeadObject` obligatorio). | Solo se habilitan plantillas oficiales y firmantes tras confirmar `D4`, `D5`, `D8`, `D10`. |
| **Etapa 4** | Interfaz operativa en `/expedientes` y gestión de `SOL-*`, selector de especialistas por idioma, vista de los 11 momentos de estado y pruebas E2E en navegador real (`320`–`1440px`). | Activación por módulos conforme se cierren validaciones. |

---

## 4. Matriz Final de Clasificación de Decisiones (`D1`–`D10`)

Cada decisión queda clasificada explícitamente utilizando las cuatro categorías normativo-técnicas exigidas:

| ID | Decisión | Clasificación Principal | Clasificaciones Secundarias / Alcance | Descripción y Estado Parametrizable |
|---|---|---|---|---|
| **D1** | Mantener `p1-fila-09` en `SOL-*` vs migrar/vincular a `EXP-*` (CUT en RutaDoc) | **`REQUIERE_TUPA_OFICIAL`** | `DECISION_TECNICA_PROPUESTA` (puente dual compatible) | Se **preservan ambos flujos (`EXP-*` y `SOL-*`)**. El modelo `PROPUESTO` soporta `expediente_id` o `solicitud_dinamica_id` para no romper `SOL-*` mientras se define si `p1-fila-09` pasa a `genera_expediente = true`. |
| **D2** | Distinción operativa en `SDA` entre Subdirección Académica, Secretaría Académica y Coordinación Centro de Idiomas (sin crear áreas ficticias ni asumir cargos CAP) | **`REQUIERE_VALIDACION_INSTITUCIONAL`** | `DECISION_TECNICA_PROPUESTA` (perfiles/capacidades sobre `SDA`) | Se mantienen `DIR` y `SDA` como únicas áreas. Los perfiles/capacidades funcionales se modelan configurables sin asumir cargos oficialmente aprobados hasta que el IESTP confirme su distribución interna. |
| **D3** | Interpretación oficial de `"Emisión de la B/V"` (Boleta de Venta SUNAT vs constancia interna) y homologación de requisitos documentales reales en `p1-fila-06` y `p1-fila-09` | **`REQUIERE_TUPA_OFICIAL`** | — | `B/V` se trata provisionalmente como **Boleta de Venta** de Tesorería (nunca `V.º B.º`). El recibo interno SIGD `REC-*` no es comprobante tributario SUNAT. No se imponen anexos inventados hasta homologación oficial. |
| **D4** | Autoridades firmantes del Certificado Académico (`CERT-*`) y nivel de firma requerido (`ReFirma`/`DNIe` vs firma institucional + CVD) en RD, Certificados, Actas e Informes | **`REQUIERE_VALIDACION_INSTITUCIONAL`** | `REQUIERE_REGLAMENTO_ACADEMICO` | El diseño soporta firma simple trazable o firma digital PKI + CVD de forma configurable (`firmantes_config`); no se impone ninguna firma obligatoria sin fundamento. |
| **D5** | Tratamiento administrativo final de resultados desfavorables (`DESAPROBADO`, `NO_ASISTIO`, `SIN_ANTECEDENTES`): Resolución formal vs comunicación académica de cierre | **`REQUIERE_VALIDACION_INSTITUCIONAL`** | `REQUIERE_REGLAMENTO_ACADEMICO` | Garantiza trazabilidad documentada del Informe/Acta evitando bloqueos silenciosos; la vía de cierre (`RESUELTO` con RD vs comunicación sin RD) se configura por regla. |
| **D6** | Política ante inasistencia (`NO_ASISTIO`) y eventual derecho a reprogramación o caducidad/vencimiento de intento | **`REQUIERE_REGLAMENTO_ACADEMICO`** | — | Sin regla aprobada, **no** habrá vencimientos automáticos ni reprogramación automática; `permite_reprogramacion` inicia en `false`. |
| **D7** | Evaluación unipersonal vs jurado colegiado (2–3 docentes) en Examen de Suficiencia (`p1-fila-09`) y suscripción conjunta del Acta | **`REQUIERE_REGLAMENTO_ACADEMICO`** | `DECISION_TECNICA_PROPUESTA` (`jurado_adicional_json` opcional) | Soporta evaluador principal único o jurado plural opcional en BD sin forzar multi-firma hasta confirmación reglamentaria. |
| **D8** | Competencia resolutiva final de `p1-fila-09` (`SDA` según catálogo actual vs elevación a `DIR`) y relación formal con `p1-fila-06` | **`REQUIERE_TUPA_OFICIAL`** | `REQUIERE_VALIDACION_INSTITUCIONAL` | Mantiene respetada la configuración actual (`SDA` en `p1-fila-09`, `DIR` en `p1-fila-06`) y deja el circuito parametrizable por procedimiento en `tupa_documento_regla`. |
| **D9** | Escala de calificación, nota mínima aprobatoria, obligatoriedad o no de examen en certificados, niveles/horas y registro libro-folio físico | **`REQUIERE_REGLAMENTO_ACADEMICO`** | — | El esquema guarda nota/nivel opcionales en JSON/campos flexibles y mantiene `requiere_evaluacion_previa = false` por defecto en `p1-fila-06`. |
| **D10** | Uso efectivo y obligatoriedad del Visto Bueno (`V.º B.º`) administrativo opcional, Memorándums (`MEM-*`) y Proveídos PDF (`PRV-*`) transversales para todo TUPA | **`DECISION_TECNICA_PROPUESTA`** *(catálogo reusable)* | **`REQUIERE_VALIDACION_INSTITUCIONAL`** *(activación obligatoria)* | El catálogo transversal permite emitir `MEM`, `PRV`, `VB_ADM`, `INF`, `ACT`, `RD` y `CERT` para cualquier trámite TUPA; `requiere_vb_previo` permanece en `false` hasta validación expresa. |

---

## 5. Qué Puede Implementarse Sin Inventar Reglas vs Qué Debe Permanecer Parametrizable

| Ámbito | Puede Implementarse Ya desde Ingeniería (Sin Inventar Reglas) | Debe Permanecer Parametrizable / Desactivado por Defecto |
|---|---|---|
| **Seguridad (Etapa 0)** | Todo el cierre de `SEG-01` a `SEG-06`: desmontar `referencia/`, blindar `DocuCore`, centralizar `validarEstadoSesionJwt`, corregir `refresh`/`usuariosAdmin`, validar `HeadObject` en MinIO antes de marcar disponible/entregable y corregir `ApiHttpError`. | Ninguna dependencia normativa; 100% ejecutable de inmediato. |
| **Tesorería vs Comprobantes (`B/V`)** | Documentar `REC-*` como constancia interna SIGD (no tributaria SUNAT) y agregar campos opcionales `NULLABLE` para registrar referencia externa de Boleta de Venta (`serie-numero`) si el operador desea anotarla. | Exigencia bloqueante de Boleta de Venta SUNAT o integración tributaria (`REQUIERE_TUPA_OFICIAL`). |
| **Organización (`DIR` / `SDA`)** | Conservar `DIR` y `SDA`, añadir tabla aditiva `habilitacion_especialidad_idioma` y filtros anti-autoatención/idioma para asignación técnica. | Creación o aprobación oficial de nuevos cargos nominales en CAP/ROF o subunidades `ltree` (`REQUIERE_VALIDACION_INSTITUCIONAL`). |
| **Flujos `EXP-*` y `SOL-*` y Certificado vs Examen** | Preservar `EXP-*` y `SOL-*` simultáneamente; crear esquema compatible (`expediente_id OR solicitud_dinamica_id`) y enlace **opcional** de `certificado_academico` hacia `evaluacion_resultado` o `antecedente_academico`. | Conversión automática de `SOL-*` a `EXP-*`; obligatoriedad de examen dentro de `p1-fila-06` (`requiere_evaluacion_previa` configurable). |
| **Catálogo Documental TUPA** | Infraestructura transversal en `sigd_doc` (`tipo_documento`, `tupa_documento_regla`, `documento_interno`, `certificado_academico`) con `HeadObject` + SHA-256 + CVD reutilizable para cualquier procedimiento TUPA. | Plantilla exacta de certificado/acta, qué documentos son obligatorios por fila TUPA, firmas digitales requeridas y `requiere_vb_previo` (`false` por defecto). |
| **Resultados, Inasistencias y Cierre** | Registrar los 11 momentos diferenciados (pendiente, realizada, aprobado, desaprobado, inasistencia, informe emitido, resuelto, disponible, entregado, archivado) sin tocar los 10 estados de `TRANSICIONES_RUTADOC`. | Nota mínima aprobatoria, jurado plural, derecho/límite de **reprogramación**, vencimientos temporales y cualquier regla de archivado automático (prohibidos sin aprobación). |
