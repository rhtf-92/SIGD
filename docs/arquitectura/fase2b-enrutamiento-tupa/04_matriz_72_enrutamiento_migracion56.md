# Matriz de Enrutamiento Institucional de los 72 Procedimientos TUPA 2026 (Migración 56 Corregida)

**Proyecto:** Sistema Integral de Gestión Documentaria (SIGD) — IESTP «Suiza»  
**Rama:** `B_GERIC`  
**Fecha:** Noviembre 2026  
**Fuentes Primarias:** TUPA 2026 oficial (R.D. N° 045-2026-IESTP-SUIZA), Ley N.º 30512, D.S. Nº 028-2007-ED, Migraciones 46, 50, 54, 55 y 56.

---

## 1. Resumen Estadístico y Clasificación Funcional

A diferencia de la versión inicial de la Migración 56 (que sobreasignó a Mesa de Partes para los 67 procedimientos operativos), esta versión corregida aplica una **clasificación funcional rigurosa y no restrictiva**:

| Grupo Funcional | Cantidad | Unidad Receptora | Justificación Operativa |
|---|---:|---|---|
| **1. Procedimientos con Expediente Formal** | **18** | `MP` (Mesa de Partes) | Trámites administrativos que legalmente producen resolución, constancia o título con CUT y expediente WORM. |
| **2. Servicios Académicos y Evaluaciones** | **21** | `SDA` (16), `CI` (3), `SEC_ACAD` (1), `DIR` (1 - CEPRETEC) | Actuaciones formativas, prácticas, cursos de idiomas y exámenes gestionados directamente ante las áreas académicas/directivas sin burocracia de MP. |
| **3. Operaciones Comerciales y Alquileres** | **18** | `DIR` (5), `TES` (13) | Contratos de alquiler mayor gestionados ante Dirección (`DIR`) y cobros/retiros de bienes agropecuarios en Tesorería (`TES`, D.S. Nº 028-2007-ED). |
| **4. Componentes Arancelarios y Mostrador** | **10** | `TES` (9), `SDA` (1 - Colación) | Tasas complementarias de titulación (caligrafiado, formato, medalla, protector, colación gestionada con SDA), venta de FUT, carnets y multas de biblioteca. |
| **5. Pendientes de Validación Institucional** | **5** | `DIR` (Inalterados) | Trámites con ambigüedades tarifarias o procedimentales (`genera_expediente = NULL`, fail-closed). |
| **TOTAL** | **72** | — | **Universo íntegro del TUPA 2026 oficial del IESTP «Suiza»** |

> **Nota de Conciliación Estadística de Unidades Receptoras en la Migración 56:**  
> Por receptor físico en la base de datos (`unidad_receptora_id`), la distribución real de las 72 filas es:  
> - `MP`: 18 (procedimientos con CUT y expediente)  
> - `SDA`: 17 (16 servicios académicos + `p4-fila-13` Colación de titulación)  
> - `CI`: 3 (cursos regulares y suficiencia de idiomas)  
> - `SEC_ACAD`: 1 (matrícula regular)  
> - `DIR`: 6 (5 contratos de alquiler mayor + 1 CEPRETEC)  
> - `TES`: 22 (13 ventas/alquileres menores + 9 componentes arancelarios de ventanilla)  
> - `DIR` (Pendientes con `genera_expediente = NULL`): 5  
> **Suma exacta: 18 + 17 + 3 + 1 + 6 + 22 + 5 = 72.** El SQL de la Migración 56 es 100% exacto y determinístico.

---

## 2. Unidades Institucionales Canónicas Utilizadas (OrganiCore - Migración 54)

- **`MP` — Mesa de Partes (`a0000000-0000-0000-0000-000000000010`):** Receptor exclusivo de los 18 procedimientos administrativos formales con expediente.
- **`TES` — Tesorería (`a0000000-0000-0000-0000-000000000011`):** Unidad financiera y de recaudación (`REQUIERE_PAGO`) para los 67 procedimientos arancelados, y receptora de caja/mostrador.
- **`CI` — Centro de Idiomas (`a0000000-0000-0000-0000-000000000013`):** Unidad receptora y responsable técnica de cursos y suficiencia de idiomas (`p1-fila-06` a `p1-fila-09`).
- **`SEC_ACAD` — Secretaría Académica (`a0000000-0000-0000-0000-000000000012`):** Unidad responsable técnica de certificados de estudios, actas, constancias de egresado, archivo y matrícula regular.
- **`SDA` — Subdirección Académica (`a0000000-0000-0000-0000-000000000001`):** Unidad receptora y responsable técnica de convalidaciones, traslados, licencias, titulación, prácticas preprofesionales y evaluaciones.
- **`DIR` — Dirección General (`a0000000-0000-0000-0000-000000000002`):** Instancia resolutiva de apelaciones y unidad responsable de CEPRETEC y contratos de alquiler de infraestructura mayor.

---

## 3. Matriz Detallada de los 72 Procedimientos

| # | Código Ref. | Denominación Oficial | Monto (S/) / Plazo (d) | Reqs | Unid. Receptora | Unid. Responsable (Perfil) | Unid. Resolutiva | Unid. Financiera | Programa / Carrera | Tipo de Circuito | Nivel de Certeza |
|---|---|---|---|---:|---|---|---|---|---|---|---|
| 1 | `p1-fila-01` | Prácticas Iniciales | S/ 35.00 / 30d | 3 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 2 | `p1-fila-02` | Prácticas Intermedias | S/ 45.00 / 30d | 3 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 3 | `p1-fila-03` | Prácticas Finales | S/ 60.00 / 30d | 3 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 4 | `p1-fila-04` | Experiencias Formativas en Situaciones Reales de Trabajo (I, II, III y IV) Por cada Módulo | S/ 46.50 / 30d | 3 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 5 | `p1-fila-05` | Certificado Modular (I, II, III y IV) Por cada Módulo | S/ 100.00 / 15d | 2 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 6 | `p1-fila-06` | Certificado de Inglés | S/ 100.00 / 15d | 2 | `MP` | `CI` (AREA_ACADEMICA) | `DIR` | `TES` | CENTRO_DE_IDIOMAS | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 7 | `p1-fila-07` | Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos del IESTP "SUIZA" | S/ 300.00 / 30d | 2 | `CI` | `CI` (AREA_ACADEMICA) | `SDA` | `TES` | CENTRO_DE_IDIOMAS | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 8 | `p1-fila-08` | Centro de Idiomas: Inglés, Portugués, Japonés Nivel Básico Paquete: 04 meses para Alumnos Externos del IESTP "SUIZA" | S/ 350.00 / 30d | 2 | `CI` | `CI` (AREA_ACADEMICA) | `SDA` | `TES` | CENTRO_DE_IDIOMAS | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 9 | `p1-fila-09` | Examen de Suficiencia de Inglés y/o Portugués | S/ 300.00 / 30d | 2 | `CI` | `CI` (AREA_ACADEMICA) | `SDA` | `TES` | CENTRO_DE_IDIOMAS | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 10 | `p1-fila-10` | CEPRETEC 2026 | S/ 400.00 / 30d | 2 | `DIR` | `DIR` (ADMINISTRATIVO) | `DIR` | `TES` | NO_APLICA | `SERVICIO_ADMINISTRATIVO` | **PROPUESTA TÉCNICA** |
| 11 | `p2-fila-01` | Alquiler del Galpón Agrícola Para la Crianza de Pollos (Por Campaña) | S/ 500.00 / 30d | 4 | `DIR` | `DIR` (ADMINISTRATIVO) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 12 | `p2-fila-02` | Alquiler de Retroproyector | S/ 100.00 / 30d | 1 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 13 | `p2-fila-03` | Alquiler de Aulas - Diario | S/ 150.00 / 30d | 4 | `DIR` | `DIR` (ADMINISTRATIVO) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 14 | `p2-fila-04` | Alquiler de la Cancha de Fútbol - Diario | S/ 100.00 / 30d | 4 | `DIR` | `DIR` (ADMINISTRATIVO) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 15 | `p2-fila-05` | Alquiler de Ambientes para servicio de alimentación. | S/ 1000.00 / 30d | 4 | `DIR` | `DIR` (ADMINISTRATIVO) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 16 | `p2-fila-06` | Alquiler del Auditorio. | S/ 300.00 / 30d | 4 | `DIR` | `DIR` (ADMINISTRATIVO) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 17 | `p2-fila-07` | Alquiler de Laboratorio de Cómputo a Terceros | S/ 20.00 / 30d | 1 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 18 | `p2-fila-08` | Venta Ambulatoria Diaria | S/ 20.00 / 30d | 4 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `OPERACION_COMERCIAL` | **PROPUESTA TÉCNICA** |
| 19 | `p2-fila-09` | Venta de Mangos (Ciento) | S/ 15.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 20 | `p2-fila-10` | Venta de Patos BB | S/ 15.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 21 | `p3-fila-01` | Venta de Patos Pichones, de acuerdo al Tamaño. | S/ 30.00 / 30d | 7 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 22 | `p3-fila-02` | Venta de Pati Pollos | S/ 15.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 23 | `p3-fila-03` | Venta de Patos adultos hembras | S/ 40.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 24 | `p3-fila-04` | Venta de Patos adultos machos | S/ 50.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 25 | `p3-fila-05` | Venta de Porcino para consumo Kg | S/ 20.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 26 | `p3-fila-06` | Venta de Porcino en Pie Kg | S/ 25.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 27 | `p3-fila-07` | Venta de Ganado Vacuno en pie Kg; EN | S/ 20.00 / 30d | 5 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `BIEN_PRODUCTIVO` | **PROPUESTA TÉCNICA** |
| 28 | `p3-fila-08` | Servicio de Empadre | S/ 50.00 / 30d | 4 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `SERVICIO_TECNICO` | **PROPUESTA TÉCNICA** |
| 29 | `p4-fila-01` | FUT | S/ 4.00 / 0d | 1 | `TES` | `TES` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `VENTA_MOSTRADOR` | **PROPUESTA TÉCNICA** |
| 30 | `p4-fila-02` | Constancia de No Adeudar (Para fines de Titulación) | S/ 16.50 / 15d | 1 | `MP` | `TES` (TESORERIA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 31 | `p4-fila-03` | Trabajo de Aplicación Profesional (Examen Teórico Práctico) | S/ 57.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 32 | `p4-fila-04` | Examen de Suficiencia Profesional (Examen Teórico Práctico) | S/ 57.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 33 | `p4-fila-05` | Expedición de Título | S/ 105.00 / 30d | 2 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 34 | `p4-fila-06` | Certificado de Estudios Superiores (6 Semestres) | S/ 124.00 / 15d | 2 | `MP` | `SEC_ACAD` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 35 | `p4-fila-07` | Visación de Certificado de Estudios Superiores | S/ 16.00 / 15d | 2 | `MP` | `SEC_ACAD` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 36 | `p4-fila-08` | Caligrafiado de Título | S/ 26.00 / 0d | 2 | `TES` | `SEC_ACAD` (TESORERIA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `COMPONENTE_PAGO` | **PROPUESTA TÉCNICA** |
| 37 | `p4-fila-09` | Derecho de Formato de Título | S/ 42.00 / 0d | 2 | `TES` | `SEC_ACAD` (TESORERIA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `COMPONENTE_PAGO` | **PROPUESTA TÉCNICA** |
| 38 | `p4-fila-10` | Inscripción de Título | S/ 120.00 / 15d | 2 | `MP` | `SEC_ACAD` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 39 | `p4-fila-11` | Medallas | S/ 100.00 / 0d | 1 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `COMPONENTE_PAGO` | **PROPUESTA TÉCNICA** |
| 40 | `p4-fila-12` | Protector de Título | S/ 100.00 / 0d | 1 | `TES` | `SEC_ACAD` (TESORERIA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `COMPONENTE_PAGO` | **PROPUESTA TÉCNICA** |
| 41 | `p4-fila-13` | Colación | S/ 100.00 / 0d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `COMPONENTE_PAGO` | **PROPUESTA TÉCNICA** |
| 42 | `p4-fila-14` | Protector de Certificado Modular | S/ 50.00 / 0d | 1 | `TES` | `SDA` (TESORERIA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `COMPONENTE_PAGO` | **PROPUESTA TÉCNICA** |
| 43 | `p4-fila-15` | Modificación de Datos del Título | S/ 269.00 / 15d | 2 | `MP` | `SEC_ACAD` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 44 | `p4-fila-16` | Derecho de duplicado de Título. | S/ 309.00 / 30d | 2 | `DIR` | `SDA` (AREA_ACADEMICA) | `DIR` | `DIR` | APLICA_PROGRAMA (11 Carreras) | `PENDIENTE_VALIDACION` | **PENDIENTE DE VALIDACIÓN INSTITUCIONAL** |
| 45 | `p5-fila-01` | Matrículas | S/ 200.00 / 15d | 3 | `SEC_ACAD` | `SEC_ACAD` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 46 | `p5-fila-02` | ADMISIÓN 2026 | S/ 250.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 47 | `p5-fila-03` | Guías del postulante | S/ 50.00 / 0d | 1 | `TES` | `SDA` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `VENTA_MOSTRADOR` | **PROPUESTA TÉCNICA** |
| 48 | `p5-fila-04` | Ingreso ADMISIÓN 2026 - Titulados | S/ 500.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 49 | `p5-fila-05` | Derecho de Reincorporación (Reingreso) | S/ 300.00 / 30d | 1 | `DIR` | `SDA` (AREA_ACADEMICA) | `DIR` | `DIR` | APLICA_PROGRAMA (11 Carreras) | `PENDIENTE_VALIDACION` | **PENDIENTE DE VALIDACIÓN INSTITUCIONAL** |
| 50 | `p5-fila-06` | Constancia de Egresado | S/ 31.00 / 15d | 1 | `MP` | `SEC_ACAD` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 51 | `p5-fila-07` | Certificado de Bachillerato | S/ 42.00 / 15d | 1 | `MP` | `SEC_ACAD` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 52 | `p5-fila-08` | Constancias (Otros: de Título, estudios, de Matrícula) | S/ 23.00 / 30d | 2 | `DIR` | `SDA` (AREA_ACADEMICA) | `SDA` | `DIR` | APLICA_PROGRAMA (11 Carreras) | `PENDIENTE_VALIDACION` | **PENDIENTE DE VALIDACIÓN INSTITUCIONAL** |
| 53 | `p5-fila-09` | Convalidación entre Planes de Estudios | S/ 46.50 / 30d | 1 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 54 | `p5-fila-10` | Convalidación por Unidades de Competencia | S/ 46.50 / 30d | 1 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 55 | `p5-fila-11` | Devolución de Expediente | S/ 21.00 / 15d | 1 | `MP` | `SEC_ACAD` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 56 | `p5-fila-12` | Evaluación Extraordinaria (A) | S/ 93.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 57 | `p5-fila-13` | Evaluación Extraordinaria (RM 069) | S/ 70.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 58 | `p5-fila-14` | Examen de Recuperación | S/ 70.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 59 | `p5-fila-15` | Examen de Cargo | S/ 70.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 60 | `p5-fila-16` | Repitencia de Unidad Didáctica | S/ 86.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 61 | `p5-fila-17` | Repitencia de Semestre | S/ 80.00 / 30d | 1 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 62 | `p5-fila-18` | Reserva de Matrícula - Ingresantes | S/ 66.00 / 15d | 1 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 63 | `p5-fila-19` | Licencia de Estudios - Estudiantes Antiguos | S/ 66.00 / 15d | 1 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 64 | `p5-fila-20` | Traslado Interno | S/ 309.00 / 15d | 1 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 65 | `p5-fila-21` | Traslado Externo | S/ 412.00 / 15d | 1 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 66 | `p6-fila-01` | Demora Devolución Libro Biblioteca | S/ 10.00 / 0d | 4 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `COMPONENTE_PAGO` | **PROPUESTA TÉCNICA** |
| 67 | `p6-fila-02` | Acceso a la Información Pública. S/. 10.00 por C/Hoja | S/ 10.50 / 10d | 2 | `DIR` | `DIR` (ADMINISTRATIVO) | `DIR` | `DIR` | NO_APLICA | `PENDIENTE_VALIDACION` | **PENDIENTE DE VALIDACIÓN INSTITUCIONAL** |
| 68 | `p6-fila-03` | Búsqueda y Duplicados de Boletas (C/U) Síllabus (C/U) Otros Trámites | S/ 10.50 / 30d | 3 | `DIR` | `SDA` (AREA_ACADEMICA) | `SDA` | `DIR` | APLICA_PROGRAMA (11 Carreras) | `PENDIENTE_VALIDACION` | **PENDIENTE DE VALIDACIÓN INSTITUCIONAL** |
| 69 | `p6-fila-04` | Titulación de Otros Institutos Tecnológicos | S/ 515.00 / 30d | 3 | `MP` | `SDA` (AREA_ACADEMICA) | `DIR` | `TES` | APLICA_PROGRAMA (11 Carreras) | `EXPEDIENTE_CUT` | **CONFIRMADA POR FUENTE** |
| 70 | `p6-fila-05` | Examen de Subsanación con Jurado | S/ 33.00 / 30d | 3 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 71 | `p6-fila-06` | Prueba de Suficiencia Académica | S/ 105.00 / 30d | 2 | `SDA` | `SDA` (AREA_ACADEMICA) | `SDA` | `TES` | APLICA_PROGRAMA (11 Carreras) | `SERVICIO_ACADEMICO` | **PROPUESTA TÉCNICA** |
| 72 | `p6-fila-07` | Carnets, Insignia y Distintivos | S/ 50.00 / 0d | 3 | `TES` | `DIR` (TESORERIA) | `DIR` | `TES` | NO_APLICA | `VENTA_MOSTRADOR` | **PROPUESTA TÉCNICA** |

---

## 4. Diferencias Respecto a la Versión Previa

1. **Corrección de la Sobreasignación de Mesa de Partes:**
   - Anteriormente, los 67 procedimientos operativos tenían `rec_cod = MP`.
   - Con la corrección, solo los **18 procedimientos administrativos sustantivos** que inician expediente formal tienen `rec_cod = MP`.
   - Los **21 servicios académicos** inician ante sus unidades técnicas naturales (`SDA`, `CI`, `SEC_ACAD`).
   - Las **18 operaciones comerciales y de bienes** inician ante `DIR` (contratos) o `TES` (caja de tesorería).
   - Los **10 componentes arancelarios y compras de mostrador** liquidan directamente en `TES`.
2. **Purga Definitiva de Nombres Apócrifos:**
   - Erradicadas las referencias a "Examen Médico", "Examen Odontológico", "Servicios Educativos Extraordinarios" y "Carné de Biblioteca" que provenían erróneamente de TUPA Pasco o notas preliminares.
   - Las 72 denominaciones coinciden al 100% con la R.D. N° 045-2026-IESTP-SUIZA.
3. **Preservación Invariable de Pendientes:**
   - Los 5 procedimientos pendientes se mantienen con `genera_expediente = NULL` y sus asignaciones de origen (`DIR`).
