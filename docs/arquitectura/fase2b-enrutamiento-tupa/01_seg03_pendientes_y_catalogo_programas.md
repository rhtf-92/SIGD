# 01 — Diagnóstico de SEG-03, Catálogo Oficial de 11 Programas y Responsables

---

## 1. Auditoría Real del Prerrequisito `SEG-03` (Revocación Uniforme de Sesiones y Habilitaciones)

### 1.1 Cobertura Actual Verificada en `backend/src/`

| Archivo / Guardia | Usa `validarEstadoSesionJwt` | Condición o Brecha Real | Estado |
|---|---|---|---|
| `src/core/auth/session-revocation.guard.ts` | Implementa validación en vivo | Valida `activo`, `estado_cuenta`, `token_version` (`401`) y `habilitacion_institucional` (`403`) | Base lista |
| `src/domains/docucore/docucore.auth.ts` | **Sí (siempre con `pool`)** | Cubre rutas DocuCore/Resoluciones/Firma (`SEG-02`) | Cubierto |
| `src/domains/identicore/auth.router.ts` | **Sí** | Solo cuando `typeof claims.tv === 'number'` en `/auth/contexto` y `/auth/me` | Parcial |
| `src/domains/organicore/usuariosAdmin.routes.ts` | **Sí (parcial)** | Solo ejecuta `validarEstadoSesionJwt` si `typeof claims.tv === 'number'` (L50) | **Brecha token sin `tv`** |
| `src/app.ts` (`requireInstitutionalRole`, `requireAdminRole`, `requireSuperAdminRole`) | **Sí (parcial)** | Solo ejecuta si `typeof claims.tv === 'number'` (L90, L121, L152); tokens sin `tv` saltan BD | **Brecha token sin `tv`** |
| `src/domains/rutadoc/rutadoc.actor-provider.ts` | **Sí (parcial)** | Solo ejecuta si `typeof claims.tv === 'number'` (L48) | **Brecha token sin `tv`** |
| `src/domains/tramicore/tramites.controller.ts` | **Sí (parcial)** | `resolverIdentidadPersona` exige `typeof claims.tv === 'number'` (L321); `exigirOperadorInstitucionalEntrega` valida siempre cuando hay token | **Brecha parcial** |
| `src/domains/tesoreria/tesoreria.router.ts` | **No** | Solo verifica firma JWT y `claims.roles`; NO valida `activo`, `estado_cuenta`, `token_version` ni `habilitacion_institucional` | **CRÍTICO (SEG-03)** |
| `src/domains/identicore/casilla.router.ts` | **No** | No valida revocación ni suspensión de cuenta en vivo | **ABIERTO (SEG-03)** |
| `src/domains/identicore/vinculoInstitucional.router.ts` | **No** | Sin `validarEstadoSesionJwt` | **ABIERTO (SEG-03)** |
| `src/domains/organicore/organizacion.router.ts` | **No** | Sin `validarEstadoSesionJwt` | **ABIERTO (SEG-03)** |
| `src/domains/organicore/adminMaestras.routes.ts` | **Vía `app.ts` parcial** | Depende de `requireAdminRole` en `app.ts` (evadible sin `tv`) | **ABIERTO (SEG-03)** |
| `src/core/storage/storage.router.ts` | **No** | Descargas/urls sin verificación viva de sesión revocada | **ABIERTO (SEG-03)** |
| `src/domains/docucore/dnieFirma.router.ts` / `modules/firma/firma.routes.ts` / `firma.controller.ts` | **No** (en routers) | Firma/cola pendientes requieren guardia uniforme | **ABIERTO (SEG-03)** |
| `src/domains/corelink/reportes.router.ts` / `modules/reportes/reportes.routes.ts` | **No** | Analítica depende de `actorProviderReportes` | **ABIERTO (SEG-03)** |
| `src/domains/identicore/identicore.router.ts`, `authorization.router.ts`, `realtime.routes.ts` | **No** | Sin middleware centralizado de revocación viva | **ABIERTO (SEG-03)** |

### 1.2 Cambios Requeridos para Cerrar `SEG-03` (Pendientes Antes de Nuevos Endpoints)

1. Crear middleware/guardia centralizado de autenticación y sesión viva que rechace tokens **sin `tv` válido** en contexto productivo/institucional (eliminando el bypass `if (typeof claims.tv === 'number')` salvo fallback explícito acotado a mocks unitarios sin BD).
2. Integrar `validarEstadoSesionJwt` de forma uniforme en **todos** los routers con autenticación: `tesoreria.router.ts`, `casilla.router.ts`, `vinculoInstitucional.router.ts`, `organizacion.router.ts`, `adminMaestras.routes.ts`, `storage.router.ts`, `dnieFirma.router.ts`, `firma.routes.ts`, `reportes.router.ts`, `identicore.router.ts`, `authorization.router.ts`, `realtime.routes.ts` y eliminar las guardas condicionales en `app.ts`, `usuariosAdmin.routes.ts`, `rutadoc.actor-provider.ts` y `tramites.controller.ts`.
3. Verificar que toda revocación (`token_version`), suspensión de cuenta (`estado_cuenta`), revocación/vencimiento de `habilitacion_institucional` y rechazo de contexto `PERSONAL` surta efecto inmediato (`401`/`403`) en el 100% de rutas privadas e institucionales.

---

## 2. Catálogo de los 11 Programas Académicos Oficiales vs Base de Datos y Código Actual

### 2.1 Evidencia Contrastada

- **Base de datos PostgreSQL (`sigd_prueba`):** **No existe ninguna tabla** de programas académicos ni vinculación programa ↔ unidad académica (`0` tablas en `sigd_org`, `sigd_auth`, `sigd_doc` o `sigd_tra`).
- **Portal oficial IESTP «Suiza» (`iestpsuiza.edu.pe`):** Publica **11 programas de estudio / carreras técnicas profesionales** (3 años / 6 ciclos académicos). En el apartado organizacional ("Nosotros") del mismo portal figura **Gestión Administrativa** como órgano administrativo institucional (junto con Gestión Académica/Organigrama), por lo que debe tratarse diferenciadamente de la carrera técnica mientras no exista resolución formal que acredite otra equivalencia curricular histórica.
- **Código frontend actual (3 listados estáticos discrepantes):**
  1. `frontend/src/types/tramiteWizard.ts` (`PROGRAMAS_ESTUDIO_CATALOGO`, 11 elementos).
  2. `frontend/src/utils/schemaFormParser.ts` (`enum` de `programaEstudios`, 11 elementos).
  3. `frontend/src/data/tupaFormulariosConfig.ts` (`CAMPOS_EVALUACION_ACADEMICA`, 8 elementos — omite 3 programas).

### 2.2 Matriz Comparativa de los 11 Programas Oficiales

| # | Código Propuesto | Denominación Vigente Oficial (`iestpsuiza.edu.pe`) | Denominaciones Anteriores / Referencias Detectadas | Estado en Frontend Actual | Unidad Académica Responsable en SIGD | Estado de Confirmación |
|---:|---|---|---|---|---|---|
| 1 | `ADE` | **Administración de Empresas** | Verificar internamente relación histórica con eventual plan *Gestión Administrativa* (órgano homónimo existe en portal) | Presente en `tramiteWizard.ts` y `schemaFormParser.ts`; **ausente** en `tupaFormulariosConfig.ts` | `SDA` (Subdirección Académica — adscripción institucional) | `CONFIRMADO_OFICIAL` (equivalencia histórica `PENDIENTE_DE_VALIDACION`) |
| 2 | `AOT` | **Administración de Operaciones Turísticas** | En frontend figura erróneamente como *Guía Oficial de Turismo* en `tupaFormulariosConfig.ts` | Correcto en `tramiteWizard.ts` y `schemaFormParser.ts`; **desactualizado** en `tupaFormulariosConfig.ts` | `SDA` | `CONFIRMADO_OFICIAL` |
| 3 | `ASAD` | **Asistencia Administrativa** | Anteriormente *Secretariado Ejecutivo* (verificar denominación exacta en resoluciones históricas) | Presente en `tramiteWizard.ts` y `schemaFormParser.ts`; **ausente** en `tupaFormulariosConfig.ts` | `SDA` | `CONFIRMADO_OFICIAL` (nombre histórico `PENDIENTE_DE_VALIDACION`) |
| 4 | `CONT` | **Contabilidad** | — | Presente en los 3 archivos | `SDA` | `CONFIRMADO_OFICIAL` |
| 5 | `CCIV` | **Construcción Civil** | — | Presente en los 3 archivos | `SDA` | `CONFIRMADO_OFICIAL` |
| 6 | `DSI` | **Desarrollo de Sistemas de Información** | Anteriormente *Computación e Informática* (referencia normativa DCBN) | Presente en los 3 archivos | `SDA` | `CONFIRMADO_OFICIAL` (equivalencia histórica `PENDIENTE_DE_VALIDACION`) |
| 7 | `EIND` | **Electricidad Industrial** | — | Presente en los 3 archivos | `SDA` | `CONFIRMADO_OFICIAL` |
| 8 | `ENF` | **Enfermería Técnica** | — | Presente en los 3 archivos | `SDA` | `CONFIRMADO_OFICIAL` |
| 9 | `MFOR` | **Manejo Forestal** | Anteriormente *Administración de Recursos Forestales* (mencionado en fuentes institucionales) | Presente en `tramiteWizard.ts` y `schemaFormParser.ts`; **ausente** en `tupaFormulariosConfig.ts` | `SDA` | `CONFIRMADO_OFICIAL` |
| 10 | `MAUT` | **Mecatrónica Automotriz** | Anteriormente **Mecánica Automotriz** | **Desactualizado en los 3 archivos** (`Mecánica Automotriz`) | `SDA` | `CONFIRMADO_OFICIAL` (corregir a *Mecatrónica Automotriz* conservando alias histórico *Mecánica Automotriz*) |
| 11 | `PAGR` | **Producción Agropecuaria** | — | Presente en los 3 archivos | `SDA` | `CONFIRMADO_OFICIAL` |

> **Nota crítica sobre *Gestión Administrativa*:** En `iestpsuiza.edu.pe` aparece explícitamente en la sección de organización institucional (*Gestión Administrativa* junto al organigrama institucional). Por regla estricta anti-suposición, **no se crea como 12.º programa** ni se fusiona sin acta/resolución que confirme si hubo un plan académico histórico llamado *Gestión Administrativa* vs *Administración de Empresas* / *Asistencia Administrativa* (`PENDIENTE_DE_VALIDACION`).

---

## 3. Unidades Orgánicas, Roles, Perfiles y Responsables Configurables

### 3.1 Unidades Orgánicas Confirmadas en BD (`sigd_org.area`)

1. **`DIR` — Dirección General** (`a0000000-0000-0000-0000-000000000002`, `nivel = 1`, `vigente = true`): Sede de Dirección General, funciones de Mesa de Partes, Tesorería y Gestión Administrativa.
2. **`SDA` — Subdirección Académica** (`a0000000-0000-0000-0000-000000000001`, `nivel = 1`, `vigente = true`): Órgano de línea académico superior bajo el cual operan las funciones de Secretaría Académica, Centro de Idiomas, Coordinación/Especialidades de Programas, Titulación, Matrícula y Prácticas/EFSRT.

**Regla:** No se inventan nuevas unidades orgánicas en `sigd_org.area` sin organigrama/ROF oficial aprobado. Cualquier subunidad futura se integrará jerárquicamente vía `area_padre_id` y `ltree` sin duplicar datos.

### 3.2 Capacidades Existentes vs Brechas en OrganiCore / IdentiCore

| Concepto Requerido | Soporte Existente en BD (`EXISTENTE`) | Brecha Detectada para Fase 2B.2 (`POR_IMPLEMENTAR` tras SEG-03) |
|---|---|---|
| Unidad responsable | `habilitacion_institucional.area_id` (`DIR`/`SDA`) + `usuario_rol.area_id` | Requerido validar alcance uniforme en SEG-03 |
| Programa de estudios | **Inexistente** en BD | Crear `sigd_org.programa_estudio` (con alias/denominaciones históricas) y FK opcional `programa_estudio_id` en asignaciones de competencia/habilitación |
| Coordinador / Jefe (cuando corresponda) | `perfil_operativo` (`GESTOR_AREA_ACADEMICA`) + `cargo` (solo 3 filas demo) | Configurar facultad funcional `COORDINADOR_PROGRAMA` / `JEFE_AREA_ACADEMICA` en `habilitacion_institucional.ambito_delegado` / tabla de competencia por programa (sin inventar cargos CAP) |
| Secretario / Personal de apoyo | Rol `SECRETARIO`, perfil `GESTOR_ADMINISTRATIVO` | Diferenciar alcance funcional Secretaría Académica (`SDA`) vs apoyo administrativo (`DIR`) |
| Docente o especialista / Especialidad académica | Rol `ESPECIALISTA`, tabla `vinculo_institucional` (`DOCENTE`, `ESTUDIANTE`, `EGRESADO`, `EXTERNO`, `ADMINISTRATIVO`, `DIRECTIVO`) | Agregar catálogo de especialidades/competencias (`programa_estudio_id`, `idioma_codigo` ej. `INGLES`/`PORTUGUES`/`JAPONES`) vinculado explícitamente a `habilitacion_institucional` — **nunca derivar permisos automáticos por tener `vinculo_institucional` `DOCENTE` o `EGRESADO`** |
| Integrante de jurado (cuando corresponda) | **Inexistente** | Tabla de conformación temporal por expediente/acto evaluativo o titulación (`rol_jurado`: Presidente, Secretario, Vocal/Evaluador) vinculada a `habilitacion_institucional` vigente y bloqueo de conflicto de interés (`solicitante_id <> integrante_persona_id`) |
| Encargatura temporal | Tablas `sigd_org.encargatura_despacho` (`0` filas) y `sigd_org.responsabilidad_temporal` (`0` filas) | Exponer/integrar lectura efectiva en `AuthorizationService` y validaciones de vigencia (`fecha_inicio`, `fecha_fin`) bajo SEG-03 |
| Alcance de facultades | `habilitacion_institucional.facultades` (`jsonb`), `ambito_delegado` (`jsonb`), `sigd_org.facultad_despacho` (`0` filas) | Tipificar esquemas de `ambito_delegado` (`areasPermitidas`, `rolesPermitidos`, `programasPermitidos`, `idiomasPermitidos`) |
| Fechas de vigencia y revocación | `habilitacion_institucional` (`fecha_inicio`, `fecha_fin`, `estado`: `'ACTIVA'|'SUSPENDIDA'|'REVOCADA'|'VENCIDA'`) + `habilitacion_auditoria` + `token_version` | Completar SEG-03 para que la revocación aplique en todos los endpoints de inmediato |
