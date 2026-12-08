# Fase 2B.1 — Catálogo Académico y Enrutamiento Institucional Transversal (SIGD IESTP «Suiza»)

**Rama:** `B_GERIC`  
**Versión TUPA en BD:** `TUPA-2026` (`c281022c-69b0-40b5-8cd4-6b25dea9af35`, `estado = 'VIGENTE'`, `R.D. N° 045-2026-IESTP-SUIZA`)  
**Estado de ejecución:** **ETAPA 1 DOCUMENTAL COMPLETADA · IMPLEMENTACIÓN BLOQUEADA POR PRERREQUISITO `SEG-03`**

---

## 1. Verificación del Prerrequisito `SEG-03`

Antes de habilitar catálogos administrativos, migraciones de enrutamiento o nuevos endpoints sensibles, se auditó el estado real de **SEG-03 (revocación uniforme de sesiones y habilitaciones)** en `backend/src/`:

- **Resultado:** **`SEG-03` NO ESTÁ CERRADO.**
- **Decisión obligatoria del prerrequisito:** **NO se ejecutan migraciones de base de datos ni se habilitan nuevos endpoints administrativos sensibles** en esta etapa. Se entrega primero:
  1. [01_seg03_pendientes_y_catalogo_programas.md](./01_seg03_pendientes_y_catalogo_programas.md): brechas concretas de `SEG-03`, contraste oficial de los **11 programas de estudios**, unidades confirmadas y modelo de responsables/habilitaciones reutilizando OrganiCore e IdentiCore.
  2. [02_matriz_72_procedimientos_y_brechas.md](./02_matriz_72_procedimientos_y_brechas.md): inventario real completo de los **72 procedimientos TUPA** vigentes en PostgreSQL, sus brechas documentales/competenciales y los **54 procedimientos sin ruta en `workflow_procedimiento_config`**.
  3. [03_modelo_enrutamiento_y_casos_prueba.md](./03_modelo_enrutamiento_y_casos_prueba.md): diseño de enrutamiento versionado reutilizando la FSM única de RutaDoc, reglas de seguridad/WORM y especificación verificable de los **4 casos de prueba A, B, C y D** sin inventar notas, plazos ni firmantes.

---

## 2. Resumen de Hallazgos Críticos de la Etapa 1

| Eje | Estado Real Verificado | Brecha Principal |
|---|---|---|
| **SEG-03 (Revocación uniforme)** | Parcial (`auth`, `usuariosAdmin`, `docucore`, parcial en `app.ts`/`rutadoc`/`tramites`) | **14 routers sin `validarEstadoSesionJwt`** (incluyendo `tesoreria.router.ts`, `casilla.router.ts`, `organizacion.router.ts`, `vinculoInstitucional.router.ts`, `storage.router.ts`, `dnieFirma.router.ts`, `firma.routes.ts`, `reportes.router.ts`, etc.) + **evasión en tokens sin `tv`** (`if (typeof claims.tv === 'number')`). |
| **11 Programas de Estudio** | **0 tablas en BD**. 3 listas desalineadas en frontend (`11`, `11` y `8` ítems) | Frontend aún usa `"Mecánica Automotriz"` en vez de `"Mecatrónica Automotriz"` y `"Guía Oficial de Turismo"` en vez de `"Administración de Operaciones Turísticas"`; `"Gestión Administrativa"` aparece en web oficial como órgano organizacional (diferenciar de carrera `"Administración de Empresas"` / `"Asistencia Administrativa"`). |
| **Unidades Orgánicas** | Solo `DIR` y `SDA` en `sigd_org.area` | No crear áreas ficticias ni jefaturas nominales no aprobadas; falta relacionar `programa_estudio` con unidad académica bajo `SDA` cuando se habilite tras SEG-03. |
| **Responsables y Habilitaciones** | Tablas base existen en Migraciones 40, 48 y 53 (`encargatura=0`, `facultad=0`, `resp_temp=0`) | Falta asociar alcance por **programa de estudios**, **especialidad académica/idioma** y rol de **jurado/evaluador**, sujeto a cierre SEG-03. |
| **Matriz TUPA (72 entradas)** | **18** con `EXP-*` y workflow en `workflow_procedimiento_config`; **54** sin workflow | **17** `SERVICIO_ACADEMICO` (`SOL-*` fuera de RutaDoc), **18** comerciales/bienes, **5** `ACTUACION_INTERNA`, **9** `OTRO_NO_RADICABLE` y **5** `PROCEDIMIENTO_PENDIENTE` (`genera_expediente = NULL`). **191 requisitos** en `PENDIENTE_HOMOLOGACION`, **0 anexos**, `canal_presentacion`/`plazo_fuente`/`calificacion_fuente = NULL` en los 72. |
