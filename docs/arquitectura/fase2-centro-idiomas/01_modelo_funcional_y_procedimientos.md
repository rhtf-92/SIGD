# 01 — Modelo Funcional, Corrección B/V, Organización y Procedimientos Piloto

---

## 1. Corrección Obligatoria: Qué es `"Emisión de la B/V"` y por qué NO es `V.º B.º`

### 1.1 Evidencia Verificada en el Repositorio (`EXISTENTE`)
En las migraciones y catálogo TUPA vigentes del proyecto se verificaron tres hechos objetivos:

1. **Texto literal del TUPA-2026 (`backend/migraciones/16_sigd_tupa_versionamiento.sql`):**
   - `p1-fila-06` (*Certificado de Inglés*), `p1-fila-09` (*Examen de Suficiencia de Inglés y/o Portugués*), `p1-fila-05`, `p1-fila-07`, `p1-fila-08`, `p1-fila-10` y procedimientos posteriores declaran el mismo par de requisitos:
     `["Pago en el Área de Tesorería", "Emisión de la B/V"]`.
   - En filas de la misma migración (por ejemplo ventas de productos/bienes), el requisito equivalente figura de forma explícita y desarrollada:
     `"Pago en Tesorería"`, ..., **`"Emisión de Boleta de Venta"`**.
2. **Clasificación automática previa en BD (`backend/migraciones/24_sigd_tupa_requisitos_documentales.sql:69-81`):**
   - El script SQL de migración clasificó automáticamente toda cadena que contuviera `%emisi%` como `tipo_requisito = 'INTERNO'` (*"Actuación o verificación interna del despacho o secretaría técnica"*). Por esa heurística técnica, `"Emisión de la B/V"` quedó registrada como `REQ-02` con tipo `INTERNO` en estado `PENDIENTE_HOMOLOGACION` (`DISEÑO_SIGD`), ocultando su relación directa con Tesorería.
3. **Implementación actual de cobro en SIGD (`20_sigd_tesoreria_orden_pago.sql` y `tesoreria.service.ts`):**
   - Al confirmar una `orden_pago` (`ORD-*`), Tesorería genera únicamente un **recibo/constancia interna de pago** (`codigo_recibo = REC-YYYY-NNNNNN`, comentario SQL: `-- Constancia / Recibo interno`).

### 1.2 Reglas de Corrección en el Diseño (`PROPUESTO` / `REQUIERE_TUPA_OFICIAL`)
- **Prohibición de confusión terminológica:** **`B/V` NO significa `V.º B.º` (*Visto Bueno*)** de Subdirección Académica ni de ninguna unidad académica.
- **Significado provisional de `B/V`:** Se trata provisionalmente como posible **Boleta de Venta** emitida en Tesorería tras efectuar el pago del derecho TUPA (`REQUIERE_TUPA_OFICIAL`: confirmar texto íntegro y práctica administrativa vigente del IESTP «Suiza»).
- **Distinción tributaria estricta:** La constancia/recibo interno de pago del SIGD (`REC-YYYY-NNNNNN`) acredita la recaudación operativa dentro del sistema **pero NO constituye un comprobante de pago tributario autorizado por SUNAT** (Boleta de Venta electrónica / sistema institucional de facturación).
- **Eliminación de dependencias inventadas:** Se suprime cualquier regla que exigiera un visto bueno académico o bloqueo obligatorio derivado del texto `"Emisión de la B/V"`.
- **Sobre un eventual Visto Bueno (`V.º B.º`) administrativo independiente:** Si en el diseño se contempla opcionalmente registrar conformidad previa de Subdirección Académica (`V.º B.º`) sobre informes o proyectos antes de elevar a Dirección General, su única justificación posible es el **control jerárquico interno propuesto** para trazabilidad entre `SDA` y `DIR`. Queda expresamente **desvinculado de `B/V`**, marcado como **opcional y parametrizable por procedimiento (`requiere_vb_previo = false` por defecto)** y clasificado como **`REQUIERE_VALIDACION_INSTITUCIONAL`**.

---

## 2. Organización Institucional: Sin Áreas Ficticias ni Cargos Asumidos

### 2.1 Principio de No Proliferación Orgánica (`EXISTENTE` + `PROPUESTO`)
- **`EXISTENTE`:** En `sigd_org.area` solo existen dos unidades orgánicas de nivel 1:
  - **`DIR`** — *Dirección General* (`a0000000-0000-0000-0000-000000000002`).
  - **`SDA`** — *Subdirección Académica* (`a0000000-0000-0000-0000-000000000001`).
- **Regla de diseño:** Se **mantienen `DIR` y `SDA` como únicas áreas físicas/orgánicas**. **No** se crean áreas ficticias en `sigd_org.area` ni subunidades obligatorias mientras la institución no apruebe su organigrama oficial en SIGD.
- **Sin asunción de cargos aprobados en CAP/ROF:** En `sigd_org.cargo` hoy solo existen 3 filas semilla de prueba (`DIRECTOR`, `OP_MPV`, `CRG_391017`). Por ello, el diseño **no asume como aprobados oficialmente** cargos nominales nuevos (como *"Coordinador del Centro de Idiomas"* o *"Secretario Académico"* como puesto presupuestal). Todo desdoblamiento de funciones dentro de `DIR` y `SDA` se expresa mediante **facultades funcionales y permisos parametrizables** sobre `habilitacion_institucional` y `asignacion_perfil_operativo` (`REQUIERE_VALIDACION_INSTITUCIONAL`).

### 2.2 Distinción Funcional de las 6 Entidades Institucionales

| Entidad / Rol Funcional | Estado Actual (`EXISTENTE`) | Responsabilidad Funcional Diferenciada (`PROPUESTO` Parametrizable) | Qué NO es / Qué NO debe asumir |
|---|---|---|---|
| **Dirección General (`DIR`)** | Área `DIR` + rol `DIRECTOR` + perfil `APROBADOR_DIRECCION`. | Máxima autoridad ejecutiva y resolutiva institucional. Emite/autoriza actos resolutivos (`unidad_resolutiva_id = DIR`), memorándums de dirección y suscripción final cuando la norma lo exija. | No realiza recepción operativa de ventanilla ni calificación docente de exámenes. |
| **Subdirección Académica (`SDA`)** | Área `SDA`. Operativamente en Fase 1 usaba el mismo usuario/bandeja `secretario_demo`. | Órgano de línea académico superior dentro de `SDA`. Supervisa actuaciones académicas de sus dependencias, emite memorándums/proveídos internos, resuelve servicios de competencia `SDA` (si se valida) y, **solo si la institución valida V.º B.º**, otorga conformidad previa antes de elevar a `DIR`. | **No** equivale al rol auxiliar de Secretaría Académica ni a un especialista de un idioma. |
| **Secretaría Académica (función bajo `SDA`)** | Solo mencionada en texto del rol `SECRETARIO` (`"Proyección y preparación de resoluciones y expedientes de titulación"`), sin perfil separado. | Función de despacho, control registral académico, verificación de legajos/actas históricas archivadas, recepción/asignación de carga en `SDA` y proyección documental de resoluciones o certificados dentro de `SDA`. | **No** es una unidad orgánica independiente fuera de `SDA`, **no** evalúa exámenes de idiomas ni reemplaza la autoridad de Subdirección o Dirección. |
| **Centro de Idiomas (función/servicio bajo `SDA`)** | Referenciado textualmente en `tupa72.destinos.ts` y procedimientos `p1-fila-07/08`. | Servicio/espacio funcional académico adscrito a `SDA` que agrupa la gestión de idiomas habilitados en el TUPA (`INGLES`, `PORTUGUES`, `JAPONES`), programas lectivos, evaluaciones de suficiencia y validación académica de estudios de idiomas. | **No** es un área orgánica separada en `sigd_org.area`, y **no** equivale a un único docente o especialista de Inglés. |
| **Coordinador del Centro de Idiomas (función propuesta)** | No existe como perfil/cargo diferenciado. | **Función operativa parametrizable** (`REQUIERE_VALIDACION_INSTITUCIONAL`): organizar programación académica, proponer o asignar evaluadores según idioma, consolidar actas/informes y emitir citaciones. Si el IESTP no designa coordinador separado, sus permisos pueden recaer en `SDA` / responsable académico designado. | No se asume como cargo formal aprobado ni como autoridad resolutiva con firma directoral. |
| **Evaluador o Especialista por Idioma** | Rol `ESPECIALISTA` (ej. `responsable_ingles_demo`) en `SDA`, sin atributo de idioma. | Operador técnico/docente con habilitación explícita por idioma (`INGLES`, `PORTUGUES`, `JAPONES`) mediante extensión `habilitacion_especialidad_idioma` (`PROPUESTO`). Ejecuta revisión académica de antecedentes, registra asistencia/inasistencia, califica evaluaciones asignadas y proyecta actas/informes. Sujeto a prohibición de autoatención (`solicitante_id !== evaluador_persona_id`). | Un especialista de Inglés **no** representa a todo el Centro de Idiomas ni queda habilitado automáticamente para Portugués o Japonés, ni puede elevar expedientes a firma unilateralmente. |

---

## 3. Matriz de Responsabilidades Funcionales (Parametrizable)

> **Nota de rigor:** Los permisos marcados con `*` representan propuestas funcionales que requieren validación institucional antes de hacerse obligatorias; el sistema permite configurar si una actuación recae en `Coordinador`, `Secretaría Académica` o directamente en `Subdirección Académica` dentro de `SDA`.

| Actuación / Hito del Proceso | Ciudadano | Mesa de Partes (`DIR`) | Tesorería (`DIR`) | Secretaría Académica (`SDA`) | Coord. Centro Idiomas* (`SDA`) | Evaluador por Idioma (`SDA`) | Subdirección Académica (`SDA`) | Dirección General (`DIR`) | Clasificación |
|---|---|---|---|---|---|---|---|---|---|
| Presentación digital o presencial (`EXP-*` o `SOL-*`) | Ejecuta | Radica / Orienta | — | — | — | — | — | — | `EXISTENTE` |
| Liquidación TUPA, cobro y emisión de recibo interno (`REC-*`) / B/V (si aplica) | Paga | Emite orden (si ventanilla) | Recauda, emite `REC-*` / B/V | — | — | — | — | — | `EXISTENTE` / `REQUIERE_TUPA_OFICIAL` |
| Calificación formal inicial y derivación `DIR -> SDA` (en `EXP-*`) | Subsana si observado | Califica y deriva | — | Recepciona en `SDA` | — | — | Supervisa | — | `EXISTENTE` |
| Asignación de especialista/evaluador filtrado por idioma | — | — | — | Ejecuta o delega en `SDA` | Propone/Asigna* | Recibe custodia individual | Supervisa | — | `DECISION_TECNICA_PROPUESTA` |
| Verificación de antecedentes de idiomas (`p1-fila-06`) | Adjunta si TUPA exige* | — | — | Contrasta legajo histórico* | Valida servicio* | Emite informe técnico | Revisa | — | `PROPUESTO` / `REQUIERE_REGLAMENTO_ACADEMICO` |
| Programación y citación de examen (`p1-fila-09` o si certificado lo exigiera) | Propone fecha tentativa / Recibe citación | — | — | Apoya notificación* | Programa y cita* | Ejecuta evaluación | Supervisa | — | `PROPUESTO` / `REQUIERE_REGLAMENTO_ACADEMICO` |
| Registro de asistencia/inasistencia, nota y Acta de Evaluación | Asiste | — | — | Archiva/Custodia | Verifica* | Registra y emite Acta | Revisa | — | `PROPUESTO` / `REQUIERE_REGLAMENTO_ACADEMICO` |
| Emisión de Informe Técnico/Académico (`INF-*`) | — | — | — | Recibe para proyección | Revisa* | Emite Informe | Toma conocimiento / Revisa | — | `PROPUESTO` / `REQUIERE_VALIDACION_INSTITUCIONAL` |
| Visto Bueno administrativo (`V.º B.º`) *solo si corresponde* | — | — | — | — | — | — | Registra V.º B.º* | — | `REQUIERE_VALIDACION_INSTITUCIONAL` (opcional) |
| Emisión/Firma de Acto Resolutivo (`RD-*` o acto `SDA`) y Certificado (`CERT-*`) | — | — | — | Proyecta borrador | Valida datos técnicos* | — | Resuelve `SDA`* | Resuelve/Firma `DIR`* | `REQUIERE_VALIDACION_INSTITUCIONAL` |
| Puesta a disposición y entrega (`Casilla`, `SMTP`, `Ticket presencial`) | Recibe / Descarga / Retira | Entrega presencial (`REC-SUIZA`) | — | — | — | — | — | — | `EXISTENTE` |

---

## 4. Diferenciación Separada de `p1-fila-06` y `p1-fila-09` (Compatibilidad `EXP-*` y `SOL-*`)

### 4.1 Comparativa Real (`EXISTENTE` en Código y BD)

| Dimensión | `p1-fila-06` — **Certificado de Inglés** | `p1-fila-09` — **Examen de Suficiencia de Inglés y/o Portugués** | Estado |
|---|---|---|---|
| **Categoría y formulario** | `PROCEDIMIENTO_APROBADO` · `DOCUMENTARIO` | `SERVICIO_ACADEMICO` · `ACADEMICO` | `EXISTENTE` |
| **Flujo e identificador vigente** | **`genera_expediente = true`** → genera `EXP-YYYY-NNNNNN` (CUT en `sigd_tra.expediente` + RutaDoc) | **`genera_expediente = false`** → genera `SOL-YYYY-XXXXXX` en `sigd_doc.solicitud_tramite_dinamico` (**fuera de RutaDoc**) | `EXISTENTE` (se preservan ambos) |
| **Tasa y plazo TUPA registrados** | `S/ 100.00` · `15` días hábiles | `S/ 300.00` · `30` días | `EXISTENTE` |
| **Idiomas admitidos** | Inglés (propio de la denominación del procedimiento) | `INGLES` o `PORTUGUES` (`tupa.catalogo-reglas.ts`) | `EXISTENTE` |
| **Unidad resolutiva en catálogo** | `DIR` (*Dirección General*) | `SDA` (*Subdirección Académica*) | `EXISTENTE` (sujeto a confirmación `D8`) |
| **Requisitos TUPA actuales** | `REQ-01`: Pago en Tesorería; `REQ-02`: Emisión de la B/V *(ambos `PENDIENTE_HOMOLOGACION`)* | `REQ-01`: Pago en Tesorería; `REQ-02`: Emisión de la B/V *(ambos `PENDIENTE_HOMOLOGACION`)* | `EXISTENTE` (`REQUIERE_TUPA_OFICIAL`) |

### 4.2 Regla de Diseño Desacoplada: Certificado vs Examen (`DECISION_TECNICA_PROPUESTA`)

1. **No asumir examen nuevo al solicitar Certificado (`p1-fila-06`):**
   - Por defecto, solicitar el *Certificado de Inglés* (`p1-fila-06`, tasa `S/ 100.00`) responde a acreditar estudios o evaluación previamente aprobados (cursos del Centro de Idiomas `p1-fila-07/08` o examen de suficiencia `p1-fila-09` aprobado con anterioridad o registro histórico equivalente). **No implica automáticamente programar examen.**
2. **Relación opcional entre evaluación aprobada y expedición del certificado:**
   - En el modelo de datos, `certificado_academico` mantiene **llaves opcionales (`NULLABLE`)** tanto hacia una evaluación aprobada (`evaluacion_resultado_id` / `acta_id`) como hacia un antecedente verificado (`antecedente_id`), de modo que un certificado pueda emitirse:
     - **Vía 1 (sin examen en ese trámite):** por verificación de antecedentes aprobados (ej. egresado de módulos previos o acta histórica de suficiencia previa).
     - **Vía 2 (con evaluación vinculada):** referenciando opcionalmente el acta aprobada de `p1-fila-09` (ya sea rendida en un trámite previo `SOL-*`/`EXP-*` o, si el reglamento lo permitiera dentro del mismo procedimiento, enlazada al mismo).
     - **Vía 3 (parametrizable si TUPA/Reglamento exigiera evaluación interna):** cada procedimiento TUPA contará con configuración paramétrica (`modalidad_acreditacion: 'SOLO_ANTECEDENTES' | 'EVALUACION_OBLIGATORIA' | 'ANTECEDENTE_O_EVALUACION'`, por defecto sin forzar examen en `p1-fila-06`), editable sin modificar código si el TUPA o Reglamento Académico oficial confirman otra regla (`REQUIERE_REGLAMENTO_ACADEMICO` / `REQUIERE_TUPA_OFICIAL`).
3. **Preservación estricta de `EXP-*` y `SOL-*`:**
   - Mientras no exista aprobación expresa para unificar `p1-fila-09` dentro de `sigd_tra.expediente` (`EXP-*`), **el flujo actual `SOL-*` (`solicitud_tramite_dinamico`) se mantiene operativo e intacto**, y el flujo `EXP-*` de `p1-fila-06` continúa usando RutaDoc.
   - Las nuevas entidades de programación, resultados, actas, informes y certificados aceptan indistintamente referencia por **`expediente_id` (`EXP-*`)** o **`solicitud_dinamica_id` (`SOL-*`)** (`CHECK` excluyente/combinado), permitiendo además un **puente opcional no destructivo** (`expediente_vinculado_id`) si en el futuro se aprueba promover una solicitud `SOL-*` a expediente `EXP-*`.
