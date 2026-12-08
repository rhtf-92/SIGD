# 02 — Flujo de Actividades, Estados de Resultados/Cierre y Catálogo Documental TUPA

---

## 1. Compatibilidad de Flujos (`EXP-*`, `SOL-*` y FSM RutaDoc)

### 1.1 Preservación de Flujos Existentes (`EXISTENTE`)
- **Trámites con expediente CUT (`EXP-*`, p. ej. `p1-fila-06`):** Siguen íntegramente la FSM congelada de 10 estados de `TRANSICIONES_RUTADOC` (`REGISTRADO`, `RECEPCIONADO`, `EN_CALIFICACION`, `OBSERVADO`, `SUBSANADO`, `DERIVADO`, `EN_REVISION`, `EN_FIRMA`, `RESUELTO`, `ARCHIVADO`) sobre tabla WORM `sigd_rut.movimiento_tramite`.
- **Solicitudes dinámicas sin CUT (`SOL-*`, p. ej. `p1-fila-09`):** Permanecen operando sobre `sigd_doc.solicitud_tramite_dinamico` (`SOLICITADO`, `EN_REVISION`, `APROBADO`, `RECHAZADO`, `ATENDIDO`, `CANCELADO`) hasta que se apruebe una estrategia compatible de unificación (`D1`).
- **Principio invariante:** No se agrega ningún estado académico, tributario o de entrega al conjunto de 10 estados de `TRANSICIONES_RUTADOC`, ni se rompe el contrato actual de `SOL-*`.

### 1.2 Política Explícita de Cero Automatismos No Reglamentados
- **Prohibido establecer vencimientos automáticos** (ni de reprogramación de examen ni de caducidad automática del expediente por inasistencia) mientras no conste norma aprobada en el Reglamento Académico (`REQUIERE_REGLAMENTO_ACADEMICO`).
- **Prohibido el archivado automático por tiempo:** `ARCHIVADO` (vía `CIERRE` en RutaDoc) o el cierre equivalente en `SOL-*` se ejecuta únicamente mediante acción explícita de operador autorizado tras concluir formalmente la atención o cuando exista regla institucional aprobada.

---

## 2. Diferenciación Exacta de los 11 Estados / Momentos del Proceso

La siguiente tabla separa con precisión qué corresponde a la **capa de evaluación académica**, a la **capa documental**, a la **FSM administrativa (`EXP-*` / `SOL-*`)** y a la **capa de entrega**:

| N.º | Momento / Estado Diferenciado | Capa / Tabla donde Vive | Relación con FSM RutaDoc (`EXP-*`) / `SOL-*` | Regla de Transición (`PROPUESTO` / Normativa) |
|---|---|---|---|---|
| **1** | **Evaluación pendiente** | Capa Académica (`evaluacion_programacion.estado = 'PROGRAMADA' | 'CITADA'`) | Expediente en `EN_REVISION` (`SDA`) o solicitud `SOL-*` en `EN_REVISION` | Se crea solo cuando el procedimiento o configuración del trámite requiera evaluación (ej. `p1-fila-09`, o `p1-fila-06` únicamente si regla parametrizada futura lo exigiera). |
| **2** | **Evaluación realizada** | Capa Académica (`evaluacion_programacion.estado = 'COMPLETADA'`) | Expediente permanece en `EN_REVISION` (o `SOL-*` en `EN_REVISION`) | Ocurre cuando en la fecha/hora programada se registra asistencia `ASISTIO` y concluye la sesión de evaluación. |
| **3** | **Aprobado** | Resultado Académico (`evaluacion_resultado.resultado_final = 'APROBADO'`) | Expediente en `EN_REVISION` (no salta por sí solo a `RESUELTO`) | Se consigna nota/nivel conforme a la escala oficial (`REQUIERE_REGLAMENTO_ACADEMICO`); habilita Acta favorable e Informe. |
| **4** | **Desaprobado** | Resultado Académico (`evaluacion_resultado.resultado_final = 'DESAPROBADO'`) | Expediente en `EN_REVISION` (espera documento/resolución final) | Resultado desfavorable formal; **no** bloquea el trámite: exige emitir Acta e Informe para decisión administrativa final (`REQUIERE_VALIDACION_INSTITUCIONAL`). |
| **5** | **Inasistencia** | Asistencia Académica (`asistencia = 'NO_ASISTIO'`, `resultado_final = 'NO_EVALUADO_INASISTENCIA'`) | Expediente permanece en `EN_REVISION` (visible como incidencia en ficha académica, nunca auto-archivado) | Registra constancia de inasistencia del postulante. No equivale a abandono automático ni genera cierre silencioso. |
| **6** | **Reprogramación** *(cuando corresponda)* | Programación Académica (`estado = 'REPROGRAMADA'` + nuevo registro `intento_numero + 1`) | Permanece en `EN_REVISION` (`SDA`) | **Desactivada o sujeta a autorización manual** por defecto mientras no exista política reglamentaria de reintentos/justificación (`REQUIERE_REGLAMENTO_ACADEMICO`). |
| **7** | **Informe emitido** | Capa Documental (`informe_academico.estado = 'EMITIDO'`, adjunto PDF + SHA-256 en `sigd_doc`) | En `EXP-*` sigue en `EN_REVISION` hasta revisión/elevación a firma (`ENVIAR_A_FIRMA`) | Sustenta técnica/académicamente la procedencia o improcedencia (por antecedentes en `p1-fila-06` o por evaluación en `p1-fila-09`). |
| **8** | **Actuación administrativa resuelta** | FSM RutaDoc **`RESUELTO`** (`EXP-*`) o estado **`APROBADO`/`ATENDIDO`** (`SOL-*`) | Transición oficial en FSM RutaDoc (`EN_FIRMA -> FIRMA -> RESUELTO`, o acto resolutivo `SDA` si aplica) | Se alcanza cuando se emite/firma el acto definitivo correspondiente según competencia (`DIR` o `SDA`), o cuando en `SOL-*` concluye el servicio académico. |
| **9** | **Documento disponible** | DocuCore + MinIO (`HeadObject` confirmado + `sha256` real + `CVD` si aplica) | Posterior o simultáneo a `RESUELTO` / conclusión de documento final | Garantiza que el PDF final (Resolución, Certificado y/o Acta entregable) existe físicamente en `sigd-expedientes` y no es un borrador ni un registro huérfano (`SEG-05`). |
| **10** | **Documento entregado** | Entrega Externa / Casilla (`entrega_registro_envio`, `notificacion_casilla`, `ticket_recojo_presencial`) | No cambia el estado de la FSM a menos que luego se archive; queda trazado en auditoría | Se registra solo ante acuse en Casilla, descarga confirmada con token temporal (`DIGITAL_EMAIL`), o cierre de entrega presencial (`RECOJO_PRESENCIAL`). |
| **11** | **Expediente archivado** | FSM RutaDoc **`ARCHIVADO`** (evento `CIERRE` WORM) | Último estado terminal de `TRANSICIONES_RUTADOC` | Ejecutado explícitamente por operador habilitado tras culminar el trámite/entrega. **Nunca** se dispara de forma automática sin norma aprobada. |

---

## 3. Catálogo Documental Oficial Reutilizable para Todo el TUPA (`PROPUESTO`)

> **Principio rector:** El modelo documental no pertenece exclusivamente al "Centro de Idiomas" ni al idioma Inglés; se diseña como **catálogo transversal en `sigd_doc`** aplicable por configuración (`tupa_documento_regla`) a cualquier procedimiento TUPA que lo necesite (idiomas, certificados modulares, prácticas, constancias, alquileres/servicios). No se impone ninguna firma ni documento obligatorio sin sustento TUPA/reglamentario.

### 3.1 Separación Estricta de las 3 Categorías Documentales (8 Documentos Revisados)

#### Categoría I — Comprobantes de Tesorería / Recaudación (Separados de Documentos Académicos y Administrativos)
1. **Boleta de Venta (`B/V` TUPA) / Recibo Interno de Pago SIGD (`REC-*`)**:
   - **`EXISTENTE` en SIGD:** Al cobrar una `orden_pago` (`ORD-*`), Tesorería emite un **recibo/constancia interna de pago (`REC-YYYY-NNNNNN`)** en `sigd_tra.orden_pago`.
   - **Aclaración normativa crítica:** El recibo `REC-*` es un documento operativo interno de recaudación en SIGD y **NO constituye un comprobante de pago tributario SUNAT** (*Boleta de Venta Electrónica*).
   - **Relación con `"Emisión de la B/V"` del TUPA (`REQ-02`):** Se trata provisionalmente como posible **Boleta de Venta** de Tesorería (`REQUIERE_TUPA_OFICIAL`), permitiendo registrar opcionalmente en la orden pagada un número de referencia de comprobante tributario externo (`serie-correlativo B/V`) cuando el instituto emita boleta SUNAT. **Nunca** se interpreta `B/V` como documento académico ni como `V.º B.º`.

#### Categoría II — Documentos Administrativos Internos y Actos Resolutivos
2. **Memorándum (`MEM-YYYY-<AREA>-NNNNNN` — `PROPUESTO`, transversal `DIR` ↔ `SDA`)**:
   - Comunicación dispositiva o de encargo interno entre unidades orgánicas existentes (`DIR`, `SDA`). Puede adjuntarse a un expediente `EXP-*` o existir como disposición administrativa general. Su uso y nivel de firma quedan parametrizables (`REQUIERE_VALIDACION_INSTITUCIONAL`), sin imponerse como paso obligatorio en todo trámite.
3. **Proveído (`EXISTENTE` en `movimiento_tramite.motivo` / `PROPUESTO` hoja PDF `PRV-YYYY-<AREA>-NNNNNN`)**:
   - Instrucción ejecutiva breve de derivación/pase entre despachos. Hoy existe de forma obligatoria e inmutable en RutaDoc como campo `proveido`/`motivo` del movimiento WORM (`EXISTENTE`). La generación de hoja PDF A4 descargable se diseña como **opcional/configurable** por procedimiento (`PROPUESTO`).
4. **Visto Bueno Administrativo (`V.º B.º` — `VB-YYYY-SDA-NNNNNN`, opcional solo si corresponde)**:
   - **No deriva de `B/V`.** Representa únicamente una conformidad electrónica o documental previa (por ejemplo de Subdirección Académica revisando el Informe/Acta antes de elevar a Dirección General).
   - Se modela como **compuerta parametrizable (`requiere_vb_previo = false` por defecto)** en la configuración del procedimiento: solo bloquea `ENVIAR_A_FIRMA` en los procedimientos donde la institución valide expresamente esa supervisión (`REQUIERE_VALIDACION_INSTITUCIONAL`).
5. **Resolución Directoral (`RD-YYYY-NNNNNN` — `EXISTENTE` en `DocuCore`)**:
   - Acto administrativo definitivo de Dirección General (`DIR`), proyectado sobre `proyecto_resolucion`, suscrito digitalmente según corresponda y publicado con SHA-256 y código verificador público **CVD** (`/validador-cvd`). Aplica a los procedimientos cuya competencia resolutiva exija Resolución Directoral (ej. `p1-fila-06` con `unidad_resolutiva_id = DIR`), sin imponerse a `SOL-*` ni a trámites donde el TUPA oficial no contemple Resolución (`REQUIERE_TUPA_OFICIAL`).

#### Categoría III — Documentos Académicos
6. **Acta de Evaluación (`ACT-YYYY-<SERV>-NNNNNN` — `PROPUESTO`)**:
   - Documento probatorio de la realización de una evaluación académica (asistencia/inasistencia, puntaje, resultado, evaluador/jurado). **Solo aplica cuando existe evaluación programada/rendida** (p. ej. `p1-fila-09`, o procedimientos con examen); no se exige en expedientes resueltos únicamente por verificación de estudios previos salvo regla reglamentaria. Sus estados (`ABIERTA` → `REGISTRADA` → `SUSCRITA`) protegen la integridad de la nota + SHA-256; la exigencia de jurado plural o firma digital PKI en el acta queda parametrizable (`REQUIERE_REGLAMENTO_ACADEMICO`).
7. **Informe Técnico / Académico (`INF-YYYY-<AREA>-NNNNNN` — `PROPUESTO`, transversal)**:
   - Sustenta con rigor la verificación de antecedentes (`p1-fila-06`) o la consolidación del resultado de evaluación (`p1-fila-09`) u otro procedimiento TUPA que requiera opinión técnica (prácticas, convalidaciones, certificados modulares). Concluye de forma estructurada (`FAVORABLE` / `DESFAVORABLE` / `CON_OBSERVACIONES`). Su firma electrónica o simple queda parametrizable (`REQUIERE_VALIDACION_INSTITUCIONAL`).
8. **Certificado Académico (`CERT-<COD>-YYYY-NNNNNN` — `PROPUESTO`, reutilizable para TUPA)**:
   - Documento oficial entregable al ciudadano que acredita estudios o dominio certificado (diseñado de forma genérica para soportar `CERT-IDI-*` y futuros certificados modulares/académicos sin duplicar tablas).
   - Mantiene enlace **opcional (`NULL`)** hacia `acta_evaluacion` / `evaluacion_resultado` y/o hacia `antecedente_academico` y/o hacia `resolucion_id`. Incorpora **SHA-256** y **CVD** verificable en `/validador-cvd`. Los firmantes exactos (Director General, co-firma Subdirección/Secretaría o Centro de Idiomas) y nivel de firma quedan parametrizables (`REQUIERE_VALIDACION_INSTITUCIONAL` / `REQUIERE_REGLAMENTO_ACADEMICO`).

### 3.2 Matriz Resumen del Catálogo Documental TUPA

| N.º | Documento | Categoría | Estado | Código | ¿Obligatorio por Defecto? | Firma / Validez (`Parametrizable`) |
|---|---|---|---|---|---|---|
| **1** | Recibo SIGD (`REC-*`) / B/V | Tesorería (Recaudación) | `EXISTENTE` (`REC-*`) + ref. `B/V` `PROPUESTO` | `REC-YYYY-NNNNNN` / Serie-N.º B/V | Cobro TUPA sí cuando haya tasa; ref. B/V tributaria pendiente | Tesorería (`REC-*` no es comprobante SUNAT) |
| **2** | Memorándum | Administrativo Interno | `PROPUESTO` | `MEM-YYYY-<AREA>-NNNNNN` | No (bajo demanda) | Titular despacho emisor *(nivel firma pendiente)* |
| **3** | Proveído | Administrativo Interno | `EXISTENTE` (texto) / `PROPUESTO` (PDF) | `seq` RutaDoc / `PRV-YYYY-<AREA>-NNNNNN` | Texto sí en derivación RutaDoc; PDF opcional | Operador con custodia |
| **4** | Visto Bueno (`V.º B.º`) | Administrativo Control | `PROPUESTO` *(desvinculado de B/V)* | `VB-YYYY-<AREA>-NNNNNN` | **No** (`false` por defecto, configurable) | Autoridad revisora si institución lo aprueba |
| **5** | Resolución Directoral | Administrativo Resolutivo | `EXISTENTE` | `RD-YYYY-NNNNNN` | Según `unidad_resolutiva_id` y regla TUPA | Director General + SHA-256 + CVD |
| **6** | Acta de Evaluación | Académico | `PROPUESTO` | `ACT-YYYY-<SERV>-NNNNNN` | **Solo si hubo evaluación** | Evaluador / Jurado *(composición pendiente)* |
| **7** | Informe Académico/Técnico | Académico / Técnico | `PROPUESTO` | `INF-YYYY-<SERV>-NNNNNN` | Configurable por procedimiento | Especialista / Responsable *(firma pendiente)* |
| **8** | Certificado Académico | Académico Entregable | `PROPUESTO` | `CERT-<MOD>-YYYY-NNNNNN` | En procedimientos de certificación (`p1-fila-06`) | SHA-256 + CVD; firmantes configurables |
