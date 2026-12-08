# SIGD — Fase 2A: Diseño Institucional y Documental del Centro de Idiomas (Versión Corregida)

**Proyecto:** Sistema Integral de Gestión Documentaria (SIGD) — IESTP «Suiza» (Pucallpa, Ucayali)  
**Rama de referencia:** `B_GERIC`  
**Estado del documento:** Diseño corregido previo a implementación (**SOLO LECTURA** sobre código, migraciones y base de datos)

---

## Convención de Etiquetado y Clasificación de Decisiones

### Etiquetado del Estado Técnico-Funcional
- **`EXISTENTE`**: Comprobado directamente en el repositorio (`backend/`, `frontend/`, migraciones SQL o base de datos `sigd_prueba`).
- **`PROPUESTO`**: Diseño técnico parametrizable sugerido para la Fase 2, ejecutable solo cuando no invente reglas institucionales ni normativas.
- **`PENDIENTE_DE_VALIDACION`**: Aspecto institucional, tributario, TUPA o reglamentario sujeto a confirmación formal antes de activarse como regla obligatoria.

### Taxonomía Obligatoria de Decisiones (`D1`–`D10`)
1. **`DECISION_TECNICA_PROPUESTA`**: Decisión de arquitectura de software, esquema relacional aditivo, seguridad o interoperabilidad técnica que no impone reglas administrativas o académicas sin respaldo.
2. **`REQUIERE_VALIDACION_INSTITUCIONAL`**: Definición orgánica, competencia de despacho, autoridad firmante o uso efectivo de documentos internos de gestión del IESTP «Suiza».
3. **`REQUIERE_TUPA_OFICIAL`**: Interpretación o homologación de requisitos, tasas, naturaleza del comprobante de Tesorería (`B/V`), obligatoriedad de anexos y canal `EXP-*` vs `SOL-*` conforme al TUPA oficial aprobado.
4. **`REQUIERE_REGLAMENTO_ACADEMICO`**: Reglas propiamente académicas: necesidad o no de examen, jurados, escala de calificación, nota mínima, reprogramaciones por inasistencia y plazos de caducidad/archivo.

---

## Principios Arquitectónicos Corregidos de la Fase 2

1. **Aclaración crítica `B/V` vs `V.º B.º` y separación financiera vs administrativa/académica**:
   - El requisito TUPA `"Emisión de la B/V"` (`REQ-02`) aparece junto a `"Pago en el Área de Tesorería"` (`16_sigd_tupa_versionamiento.sql`, y en otras filas figura explícitamente como `"Emisión de Boleta de Venta"`). Se trata provisionalmente como posible **Boleta de Venta** de Tesorería (`REQUIERE_TUPA_OFICIAL`), **nunca** como `V.º B.º` (*Visto Bueno*) de Subdirección Académica.
   - En SIGD (`20_sigd_tesoreria_orden_pago.sql`), Tesorería emite actualmente un **recibo/constancia interna de pago (`REC-YYYY-NNNNNN`)**; este recibo **no constituye un comprobante tributario SUNAT**.
   - Cualquier **visto bueno administrativo (`V.º B.º`)** que se contemple entre áreas queda completamente separado de `B/V`, tratado como **mecanismo opcional y parametrizable** sujeto a validación institucional, eliminando toda dependencia bloqueante inventada.
2. **Diferenciación de `p1-fila-06` vs `p1-fila-09` y preservación compatible de `EXP-*` y `SOL-*`**:
   - **Certificado de Inglés (`p1-fila-06`)** opera hoy como trámite con expediente CUT (`genera_expediente = true`, `EXP-*`) y **no asume rendir un examen nuevo**: la relación entre evaluación aprobada y certificación es **opcional y parametrizable**.
   - **Examen de Suficiencia (`p1-fila-09`)** opera hoy como solicitud académica dinámica (`genera_expediente = false`, `SOL-*`). **Se preservan ambos flujos (`EXP-*` y `SOL-*`)** sin rupturas ni migración forzada hasta aprobar una estrategia compatible.
3. **No crear unidades orgánicas ficticias ni asumir cargos aprobados en CAP/ROF**:
   - En `sigd_org.area` se mantienen únicamente **`DIR`** y **`SDA`**. Se distinguen funcionalmente Subdirección Académica, Secretaría Académica, Centro de Idiomas, Coordinador del Centro de Idiomas, Evaluador/Especialista por idioma y Dirección General mediante facultades/capacidades parametrizables, sin dar por aprobados cargos formales no validados.
4. **Catálogo documental reutilizable para todo el TUPA**:
   - Los 8 tipos documentales analizados (Boleta de venta/comprobante de pago, Memorándum, Proveído, Informe, Acta de evaluación, Visto bueno opcional, Resolución Directoral y Certificado) se estructuran en un **catálogo genérico configurable por procedimiento TUPA**, sin imponer firmas, documentos obligatorios ni automatismos exclusivos de Inglés.
5. **Compatibilidad absoluta con la FSM RutaDoc y cero cierres/vencimientos automáticos**:
   - La FSM de 10 estados de `TRANSICIONES_RUTADOC` no recibe estados nuevos incompatibles; los estados de evaluación, informe, disponibilidad y entrega viven en sus capas propias. **No** se establecen vencimientos ni archivados automáticos sin reglas reglamentarias aprobadas.
6. **Seguridad primero (Etapa 0 bloqueante)**:
   - Se mantiene intacta la **Etapa 0** para cerrar los hallazgos `SEG-01` a `SEG-06` antes de exponer cualquier endpoint institucional nuevo de Fase 2.

---

## Índice de Entregables Actualizados (10 / 10)

| Archivo | Entregables Cubiertos | Enfoque Corregido |
|---|---|---|
| [`01_modelo_funcional_y_procedimientos.md`](./01_modelo_funcional_y_procedimientos.md) | **1. Modelo funcional**, **2. Matriz institucional** y **Corrección `B/V`** | Organización sobre `DIR`/`SDA` sin cargos asumidos, separación `p1-fila-06` (`EXP-*`) vs `p1-fila-09` (`SOL-*`) y análisis documentado de `"Emisión de la B/V"`. |
| [`02_flujo_actividades_y_documentos.md`](./02_flujo_actividades_y_documentos.md) | **3. Flujo + 11 estados de cierre** y **4. Catálogo documental TUPA reutilizable** | Separación de comprobantes de Tesorería, documentos administrativos y académicos; los 11 momentos desde *evaluación pendiente* hasta *expediente archivado* sin vencimientos automáticos. |
| [`03_modelo_datos_y_endpoints.md`](./03_modelo_datos_y_endpoints.md) | **5. Modelo de datos parametrizable** y **6. Contratos REST** | Soporte compatible para `expediente_id` (`EXP-*`) y `solicitud_dinamica_id` (`SOL-*`), enlace opcional certificado ↔ evaluación/antecedente y catálogo `tupa_documento_regla`. |
| [`04_diagrama_actividades_centro_idiomas.puml`](./04_diagrama_actividades_centro_idiomas.puml) | **7. Diagrama UML de actividades** | Carriles corregidos diferenciando Tesorería (`REC-*` / `B/V` no tributario SIGD), flujo `p1-fila-09` (`SOL-*` / puente) vs `p1-fila-06` (`EXP-*`), `V.º B.º` opcional y cierre sin archivado automático. |
| [`05_riesgos_plan_y_decisiones.md`](./05_riesgos_plan_y_decisiones.md) | **8. Riesgos y Seguridad**, **9. Plan Etapa 0–4** y **10. Matriz `D1`–`D10`** | Plan concreto ejecutable de Etapa 0, matriz clasificada de `D1`–`D10` en las 4 categorías exigidas y frontera exacta entre ingeniería configurable vs reglas pendientes. |
