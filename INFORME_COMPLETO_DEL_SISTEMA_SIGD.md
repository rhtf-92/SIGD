# INFORME COMPLETO DEL SISTEMA INTEGRAL DE GESTIÓN DOCUMENTARIA (SIGD)

**Institución:** Instituto de Educación Superior Tecnológico Público "Suiza" — Pucallpa, Coronel Portillo, Ucayali, Perú  
**Sistema:** Sistema Integral de Gestión Documentaria (SIGD)  
**Fecha del informe:** 27 de noviembre de 2026  
**Versión del repositorio analizado:** commit `ed60fdab` (20/11/2026, "avances") + **14 cambios sin confirmar** en el árbol de trabajo  
**Alcance:** monorepo completo (`backend/`, `frontend/`, `docker-compose.yml`, documentación rectora)  
**Metodología:** inspección estática del código + ejecución real de tipado y suites unitarias. No se ejecutaron pruebas E2E con Testcontainers ni despliegue Docker durante este informe.  
**Convención:** 🟢 **verificado en código/ejecución** · 🟡 **documentado pero no verificado en ejecución** · 🔴 **discrepancia o riesgo detectado**

---

## 1. RESUMEN EJECUTIVO

### 1.1 Dictamen técnico

El SIGD es un sistema **arquitectónicamente completo y funcionalmente amplio**: SPA React 19, API Express 5, PostgreSQL 18 con seis esquemas canónicos, almacenamiento S3 (MinIO), auditoría inmutable WORM, outbox transaccional, SSE en tiempo real y un marco normativo peruano explícitamente modelado. El tipado estático de ambos núcleos compila sin errores.

Sin embargo, **el estado actual del repositorio no corresponde a la certificación "100% conforme" que afirman los documentos institutional**. En la fecha de este informe:

| Indicador | Resultado real | Interpretación |
|---|---|---|
| Tipado backend (`tsc --noEmit`) | 🟢 0 errores | Conforme |
| Tipado frontend (`tsc --noEmit`) | 🟢 0 errores | Conforme |
| Pruebas unitarias backend | 🔴 **524 pasan / 15 fallan / 9 omitidas** (548 totales; 5 de 33 suites fallan) | No conforme |
| Pruebas frontend | 🔴 **475 pasan / 9 fallan** (484 totales; 4 de 58 suites fallan) | No conforme |
| Árbol de trabajo | 🔴 12 archivos modificados + 2 nuevos, sin commitear | Estado en progreso |
| Módulos activos por defecto | 🟡 7 de 11 entradas de menú; 4 módulos desactivados | Parcial |
| Documentación vs código | 🔴 Cifras de endpoints, tests, tablas y rutas desalineadas | Requiere rectificación |

**Veredicto:** 🟠 **SISTEMA OPERATIVO EN BASE, PERO NO CERTIFICABLE EN SU ESTADO ACTUAL.** La arquitectura y las capacidades centrales existen y son verificables; la calidad documental y la verde de pruebas deben corregirse antes de cualquier despliegue institucional o declare de conformidad.

### 1.2 Lo que el sistema hace bien (evidencia verificada)

- Transacciones ACID reales con CUT atómico `EXP-YYYY-XXXXXX` y bloqueo pesimista.
- Bitácora WORM con hash SHA-256, triggers anti-`UPDATE`/`DELETE` y correlación por `X-Correlation-ID`.
- Despachador *Transactional Outbox* con `SELECT … FOR UPDATE SKIP LOCKED` y stream SSE.
- Carga desacoplada a MinIO mediante URLs prefirmadas, validación de *magic bytes* `%PDF-` y SHA-256 en cliente.
- RBAC con seis roles canónicos, guardas JWT en backend y rutas protegidas en frontend.
- Motor de plazos LPAG con corte legal 16:30, feriados de Ucayali (24 junio, 13 octubre) y semáforo SLA de 30 días hábiles.
- Motor de firma con protocolo `refirma://`, CVD y validador público.
- Infraestructura Docker de cinco servicios con healthchecks y volúmenes persistentes.

### 1.3 Lo que impide la certificación

1. **24 pruebas fallan en el estado actual** (15 backend + 9 frontend), concentradas en los cambios sin confirmar de RBAC, dominio de correo institucional, login y sincronización DRL.
2. **La documentación sobrecertifica**: habla de 56 endpoints, 1.043 pruebas aprobadas y 51 tablas, mientras el código tiene ~90 registros activos, 65 tablas y 24 pruebas fallidas.
3. **Persistencia efímera en firma** (sesiones y documentos en `Map` en memoria) y **fallbacks hardcodeados** que pueden ocultar fallos de base de datos.
4. **Ausencia de limitación de tasa** (`express-rate-limit` y `helmet` no están instalados) y credenciales en archivos `.env`.
5. **Contratos frontend ↔ backend desalineados** en recuperación de contraseña, callback de Refirma y catálogo de Ubigeo.

---

## 2. IDENTIDAD INSTITUCIONAL Y GOBERNANZA

| Dimensión | Detalle |
|---|---|
| Entidad titular | IESTP "Suiza" (Instituto de Educación Superior Tecnológico Público "Suiza") |
| Sede | Distrito de Callería, provincia de Coronel Portillo, departamento de Ucayali, Perú |
| Programa | Desarrollo de Sistemas de Información (PE DSI), semestre 2026-II |
| Unidad rectora | Taller de Programación Web / Proyecto Integrador SIGD |
| Product Owner | Ing. Renato Henyer Tarazona Flores (`rhtf-92`) |
| Equipo | 22 miembros frontend + 21 backend, organizados en 6 grupos modulares |
| Gobernanza | Seis grupos acoplados por dominio: frontend M01–M06 ↔ backend IdentiCore, TramiCore, OrganiCore, DocuCore, RutaDoc y CoreLink |

### 2.1 Matriz de correspondencia de los seis grupos

| Grupo | Dominio funcional | Subdominio backend | Esquema | Estado operativo |
|---|---|---|---|---|
| 1 | Registro documentario, ventanilla y mesa de partes | RutaDoc (parcialmente TramiCore) | `sigd_rut`, `sigd_tra` | 🟢 Activo |
| 2 | Identidad, usuarios, ubigeo y casilla | TramiCore / IdentiCore | `sigd_tra`, `sigd_auth` | 🟢 Activo |
| 3 | Bandeja de trabajo y gestión de expedientes | OrganiCore | `sigd_org` | 🟢 Activo |
| 4 | Administración, seguridad RBAC y auditoría | IdentiCore | `sigd_auth`, `sigd_audit` | 🟢 Activo (guardas RBAC en progreso) |
| 5 | Flujos académicos, firma y validez CVD | DocuCore | `sigd_doc` | 🟡 Parcial (firma activa; proyecto de resoluciones y flujos desactivados) |
| 6 | Indicadores, KPIs MGD y accesibilidad | CoreLink | `sigd_audit` | 🟡 Parcial (SSE y auditoría activos; reportes desactivados) |

---

## 3. ARQUITECTURA GENERAL

### 3.1 Diagrama de componentes (verificado)

```mermaid
flowchart TD
    A["Ciudadano / Estudiante / Servidor / Director"] --> B["SPA React 19 · Vite 6 · React Router 7"]
    B --> C["Axios: JWT Bearer + X-Correlation-ID + RFC 7807/9457"]
    C -->|"/api/v1 via proxy Vite"| D["Express 5 · Node 20 · app.ts"]
    D --> E["CORS → JSON → AsyncLocalStorage → Auditoría de acceso"]
    E --> F["Guardas JWT/RBAC"]
    F --> G["8 dominios: identicore, organicore, docucore, tramicore, rutadoc, bandejaOperativa, titulacion, corelink"]
    G --> H[("PostgreSQL 18 · 6 esquemas · 65 tablas · 24 funciones")]
    G --> I[("MinIO S3 · URLs prefirmadas")]
    G --> J[("Redis 7 · sesiones de firma / caché")]
    G --> K["Outbox WORM + BusSse"]
    K --> L["/api/v1/realtime/stream → notificaciones en SPA"]
    B -.->|"refirma://"| M["Refirma Suite RENIEC"]
    B -->|"PUT directo"| I
    I --> N["Validador público CVD"]
```

### 3.2 Stack tecnológico real

| Capa | Tecnología | Versión verificada (`package.json`) |
|---|---|---|
| Orquestador raíz | npm scripts + concurrently | Node ≥20, npm ≥10 |
| Frontend | React / React Router / TanStack Query | `^19.1.1` / `^7.8.0` / `^5.83.0` |
| Frontend | Vite / TypeScript / Tailwind | `^6.3.5` / `^5.9.2` (local 5.9.x) / `^4.1.11` |
| Frontend | Zod / React Hook Form / Vitest | `^4.6.2` / `^7.88.0` / `^5.0.0` |
| Backend | Express / TypeScript / Node | `^5.1.0` / `^5.8.3` / ≥20 |
| Backend | PostgreSQL (`pg`) / Redis (`ioredis`) | `^8.14.1` / `^6.0.0` |
| Backend | AWS S3 SDK / Argon2 / Zod | `^3.1143.0` / `^0.45.1` / `^3.24.2` |
| Backend | Vitest / Testcontainers / k6 | `^3.1.3` / `^10.21.1` / externo |
| Infraestructura | Docker Compose | PostgreSQL 18 alpine, MinIO, Redis 7, Node 20 alpine ×2 |

> 🔴 El README de frontend menciona Node `>=24.19.0 <25`, Zod 3.x, Zustand, `react-pdf`/PDF.js y `ErrorBoundary`; ninguno de esos datos coincide con el código real (ver §11).

### 3.3 Topología de despliegue (`docker-compose.yml`)

| Servicio | Imagen | Puerto host (default) | Puerto interno | Healthcheck |
|---|---|---|---|---|
| `postgres` | `postgres:18-alpine` | **5434** | 5432 | `pg_isready` |
| `minio` | `elestio/minio:latest` | 9000 / 9002 | 9000 / 9001 | `/minio/health/live` |
| `redis` | `redis:7-alpine` | 6379 | 6379 | `redis-cli ping` |
| `backend` | `node:20-alpine` | 3000 | 3000 | `wget /health` |
| `frontend` | `node:20-alpine` | 5173 | 5173 | vía dependencia |

- Volúmenes persistentes: `pgdata`, `miniodata`, `redisdata`.
- El backend depende de postgres, minio y redis en estado `healthy`; el frontend depende del backend.
- El proxy de Vite en Docker apunta a `http://backend:3000`; en host, a `http://localhost:3000`.
- 🔴 README indica PostgreSQL en 5432; Compose lo publica en 5434 por defecto. Usar `${POSTGRES_PORT}` en `DATABASE_URL`.

---

## 4. BACKEND: API, DOMINIOS Y PERSISTENCIA

### 4.1 Estructura y pipeline

`backend/src/app.ts` (762 líneas) construye la aplicación:

1. `express()` con `x-powered-by` desactivado.
2. `corsMiddleware` → `express.json()` → `contextMiddleware` (`AsyncLocalStorage`, UUID de correlación) → `crearAuditoriaAccesoMiddleware` (registra cada petición en `sigd_audit.bitacora_auditoria`).
3. Guardas RBAC globales sobre administración y auditoría (🟢 añadidos en el trabajo sin commitear; ver §9.1).
4. Montaje de routers por dominio.
5. `errorMiddleware` final con `application/problem+json`.

Sondas: `GET /health` (sin consultar BD) y `GET /ready` (`SELECT 1`, devuelve 503 si falla).

### 4.2 Dominios verificados

| Dominio | Archivos TS | Responsabilidades principales |
|---|---:|---|
| `identicore` | 11 | Login/refresh JWT, registro de personas naturales y jurídicas, validación DNI/RUC Módulo 11, ubigeo Ucayali, casilla electrónica fehasciente |
| `organicore` | 10 | Usuarios administrativos, tablas maestras, organigrama `ltree`, calendario laboral y feriados |
| `docucore` | 18 | Foliado AGN, firma Refirma, callback y CVD, resoluciones (desactivado), generador A4 |
| `tramicore` | 8 | CUT atómico, radicación virtual, ventanilla presencial, TUPA, consulta pública |
| `rutadoc` | 30 | FSM documental, derivaciones, atención, acumulación, observación, subsanación, trazabilidad y SLA |
| `bandejaOperativa` | 4 | Bandeja de trabajo del servidor y clasificador CCD |
| `corelink` | 7 | Reportes MGD (desactivado), analytics y stream SSE |
| `titulacion` | 4 | Flujos académicos (desactivado; persiste en JSON local) |

### 4.3 Inventario de endpoints

- 🟢 **114 registros** `router|app.(get|post|put|patch|delete)` con ruta literal en `src/`.
- 🟢 **~90 activos** con la configuración por defecto; 17 detrás de banderas desactivadas; 7 en routers no montados.
- 🔴 La documentación afirma **56 endpoints**; el número real es superior y además existen aliasduplicados (`/api/v1/usuarios` y `/api/v1/admin/usuarios`, `/api/v1/firma` y `/api/v1/firmas`, etc.).

Rutas representativas verificadas:

| Área | Endpoints |
|---|---|
| Trámites | `POST /api/v1/tramites/radicacion-virtual`, `POST /ventanilla-presencial`, `GET /tipos`, `GET /tupa`, `GET /consulta-publica/:cut`, `GET /ventanilla/cargo/:cut` |
| Expedientes | `GET /api/v1/expedientes`, `/:id`, `/:id/trazabilidad`, `/:id/foliacion`, `/:id/sla-status`, `/clasificador-ccd`, `/bandeja-operativa`; `POST /:id/derivar`, `/:id/atender`, `/:id/acumular`, `/:id/observar`, `/:id/subsanar`, `/:id/revertir-actuacion` |
| Identidad | `POST /api/v1/auth/login`, `/refresh`, `/logout`, `GET /me`, `/perfil`, `POST /registro-ciudadano`, `/registro-persona-juridica`, `GET /ubigeo/distritos-ucayali` |
| Casilla | `GET /api/v1/casilla/notificaciones`, `/:id`, `/estadisticas`, `/documento/descargar`, `/acuse/descargar`; `PATCH /:id/lectura`; `POST /:id/acuse` |
| Firma/CVD | `POST /api/v1/firma/invocar-refirma`, `/callback-refirma/:sesionId`, `GET /documento/:id`, `GET /api/v1/validador/cvd/:codigo`, `GET /api/v1/validador-cvd/verificar/:cvd` |
| Storage | `POST /api/v1/storage/presigned-url`, `/confirmar-carga`, `GET /download/:bucket/:key` |
| Admin/Auditoría | `GET/PUT /api/v1/admin/roles-permisos`, `GET /api/v1/admin/auditoria/bitacora`, `GET /api/v1/auditoria/logs`, `/resumen`, `/validar-worm`, `POST /auditoria/acceso`, `/accion` |
| Realtime | `GET /api/v1/realtime/stream` (SSE con `last-event-id`) |
| Desactivados por defecto | Titulación (6), reportes (7), resoluciones (4) |

### 4.4 Configuración de módulos

`backend/src/config/modulosActivos.ts` y `frontend/src/config/modulosActivos.ts` comparten cuatro identificadores desactivables:

`flujo-validez`, `workflow`, `proyecto-resolucion`, `reportes-tableros`.

- Por defecto los cuatro están desactivados (`DESACTIVADOS_POR_DEFECTO = [...MODULOS_VALIDOS]`).
- `MODULOS_DESACTIVADOS=none|ninguno|todos` (backend) / valor equivalente en frontend los activa.
- 🔴 Backend nunca consulta `flujo-validez`: solo se usan tres comprobaciones (`workflow`, `reportes-tableros`, `proyecto-resolucion`).
- Firma, visor CVD y validador público **permanecen accesibles** aunque `flujo-validez` esté desactivado (excepción deliberada en las rutas `/flujo-validez-legal/firma` y `/visor-cvd`).

### 4.5 Modelo de datos y migraciones

🟢 Datos verificados en `backend/migraciones/` (23 archivos SQL):

| Esquema | Tablas | Función principal |
|---|---:|---|
| `sigd_audit` | 2 | Bitácora WORM, eventos outbox |
| `sigd_auth` | 14 | Cuentas, personas, sesiones, casilla y notificaciones |
| `sigd_org` | 13 | Áreas `ltree`, cargos, roles, calendario laboral |
| `sigd_doc` | 13 | Documentos, JSON Schema, firma digital, resoluciones |
| `sigd_tra` | 8 | Expedientes, CUT, TUPA, foliación, acumulación |
| `sigd_rut` | 15 | Movimientos FSM, derivaciones, particiones, vistas |
| **Total** | **65** | **24 funciones** `CREATE [OR REPLACE] FUNCTION` |

- El runner `src/db/migrate.ts` aplica solo `migraciones/*.sql` en orden alfabético, dentro de transacción, con `pg_try_advisory_lock(987654321)` y verificación SHA-256 en `public.sigd_migraciones`.
- `server.ts` ejecuta migraciones al arrancar salvo `MIGRATE_ON_BOOT=false`.
- 🔴 Existen 40 archivos SQL adicionales en `backend/docs/` que **no son ejecutados** por el pipeline productivo. Uno de ellos (DDL RutaDoc difiere del SQL ejecutable) provoca un fallo en `tests/unit/domains/rutadoc/migration-sync.spec.ts`.
- 🔴 Los tests E2E aplican primero un fixture, luego DDL de `docs/` y después las migraciones: orden distinto al productivo.

### 4.6 Patrones transversales verificados

- **CUT atómico:** función SQL con bloqueo pesimista `FOR UPDATE`; correlativo anual de 6 dígitos.
- **WORM:** triggers PostgreSQL rechazan `UPDATE`/`DELETE` de asientos; cada evento lleva SHA-256 y `X-Correlation-ID`.
- **Outbox:** worker con `SELECT … FOR UPDATE SKIP LOCKED`; puente `NOTIFY` + `BusSse` para notificaciones en vivo.
- **Almacenamiento:** URLs prefirmadas SigV4, subida directa del navegador a MinIO, confirmación posterior; validación de `%PDF-` y SHA-256 con Web Crypto API.
- **Contratos de error:** `errorMiddleware` produce RFC 7807/9457 (`type`, `title`, `status`, `detail`, `code`, `correlation_id`, `invalid_params`).

---

## 5. FRONTEND: APLICACIÓN, RUTAS Y MÓDULOS

### 5.1 Estructura

🟢 251 archivos `.ts/.tsx` de producción en `frontend/src`:

| Área | Archivos | Contenido |
|---|---:|---|
| `components/` | ~100 | Componentes de expedientes, trámite, firma, administración, landing y comunes |
| `hooks/` | 29 | Hooks de dominio: SLA, horario de corte, casilla, SSE, refirma, TUPA, RBAC, etc. |
| `pages/` | 38 | Páginas de registro, trámite, expedientes, casilla, administración, reportes y flujos |
| `services/` | 9 | Servicios HTTP (casilla, ubigeo, usuarios, exportadores, asistente) |
| `utils/` | 17 | `slaCalculator`, `foliado`, `magicBytesValidator`, `cryptoSha256`, `cvdValidator`, exportadores |
| `api/` | 4 | Cliente Axios, acciones de expediente,CCD/foliado |
| `routes/` | 4 | `AppRouter`, `AdminRoutes`, `ProtectedRoute` |
| `config/`, `types/`, `stores/`, `schemas/` | ~40 | Configuración de módulos/entorno, contratos, store de sesión, esquemas Zod |

### 5.2 Rutas declaradas

🟢 **35 rutas**: 28 en `AppRouter.tsx` + 7 anidadas en `AdminRoutes.tsx`.

Públicas: `/`, `/login`, `/recuperar-password`, `/acceso-denegado`, `/consulta`, `/consulta/:cut`, `/registro`, `/validador-cvd`.

Protegidas (con permisos RBAC en cliente): `/casilla` (+alias), `/tramite`, `/tramite/mesa-partes-virtual`, `/tramite/ventanilla-presencial` (+alias `/ventanilla`), `/expedientes`, `/expedientes/:id`, `/administracion/*` (índice, usuarios, roles-permisos, auditoría, tablas-maestras, calendario-laboral, seguridad).

Condicionadas por módulo: `/flujo-validez-legal`, `/flujos/titulacion`, `/flujos/proyector-resoluciones`, `/reportes`, `/reportes/dashboard` — las cuatro desactivadas por defecto. Permanecen visibles `/flujo-validez-legal/firma` y `/visor-cvd`.

El catálogo de menú (`src/config/modulos.ts`) tiene 11 entradas; con la configuración actual se muestran **7**.

### 5.3 Cliente HTTP y estado

- 🟢 `api/client.ts`: `baseURL` normalizada al origen, timeout 15.000 ms, bearer desde `localStorage`/`sessionStorage`, `X-Correlation-ID` UUIDv4, cola de refresco ante 401, mapeo de `ApiProblemDetails` a `ApiHttpError`.
- 🟢 TanStack Query con `staleTime: 60 s` y `retry: 1`.
- 🟢 Store de autenticación basado en `useSyncExternalStore` (no Zustand).
- 🔴 No hay `ErrorBoundary` en `src`, pese a lo afirmado en la documentación.

### 5.4 Lógica normativa en cliente

| Utilidad / hook | Comportamiento verificado |
|---|---|
| `useHorarioCorte.ts` | Zona `America/Lima`, corte a las 16:30, alerta desde 16:15, sincronización con header `Date` del backend |
| `slaCalculator.ts` | 15 feriados recurrentes (incluye 24-06 y 13-10 de Ucayali), plazo 30 días hábiles, semáforo `NORMAL`/`ALERTA`/`CRÍTICO`/`VENCIDO` |
| `fileValidation.ts` / `magicBytesValidator.ts` | Validación de `%PDF-` y hash SHA-256 |
| `cvdValidator.ts` / `validadores CVD` | Formato `CVD-AAAA-TIPO-CORRELATIVO-SUFIJO` |
| `foliado.ts` / `foliadoValidator.ts` | Foliación correlativa F.1…N, sin saltos ni duplicados |
| `usePresignedUpload.ts` | Flujo real de presigned URL; modo `demo://` condicionado por bandera |
| `useCasillaNotifications.ts` | Suscripción SSE real a `/api/v1/realtime/stream` |

> 🟡 Matiz: con exactamente 30 días consumidos (`diasRestantes = 0`) el semáforo marca `CRITICO`, no `VENCIDO` (`slaCalculator.ts:166`), aunque los documentos describan `<= 0` como vencido.

### 5.5 Accesibilidad

🟢 Evidencia estática en 251 archivos de producción: **484 atributos `aria-*`**, 182 `role=`, 39 `aria-live=`, 143 `aria-hidden=`, 83 `focus-visible`, 22 `.focus()`.

Buenas prácticas confirmadas: `CcdTreeSelector` implementa patrón `tree` con roving `tabIndex` y teclado completo; `AccionModal` usa `<dialog>` nativo con `showModal()`, trampa de foco y restauración; `BottleNeckHeatmap` sustituye el color por glifos y etiquetas.

🔴 Lagunas: `SearchableSelect` no permite navegar opciones con flechas/Home/End; los 44 px de objetivo táctil y el foco de 3 px solo se aplican bajo `.m03`; no hay `prefers-reduced-motion`; **no se ha realizado auditoría WCAG 2.1 AA automatizada**. La afirmación documental de "cumplimiento AA 100%" no está acreditada.

---

## 6. MARCO NORMATIVO Y SU IMPLEMENTACIÓN

| Norma | Exigencia | Implementación verificada | Observación |
|---|---|---|---|
| TUO Ley 27444 (D.S. 004-2019-JUS) | Corte legal 16:30 (Art. 138), plazo 30 días hábiles (Arts. 142-143), acumulación (Art. 160), notificación en casilla (Art. 20) | `useHorarioCorte.ts`, `slaCalculator.ts`, `sigd_tra.acumular_expediente`, `casilla.router.ts` | 🟢 Modelado. El backend usa `>= 16:30` como frontera |
| MGD-PCM (D.S. 026-2016-PCM, R.S.G. 001-2017-PCM) | CUT, inalterabilidad WORM, KPIs VTEP/TPR/ICL/PEO | `fn_generar_cut`, `sigd_audit.bitacora_auditoria`, `dashboardMetrics.ts` | 🟡 KPIs en módulo `reportes-tableros`, desactivado por defecto |
| Ley 27269 / D.S. 070-2013-PCM | Firma digital IOFE, CVD 16 caracteres, estampa marginal y QR | `refirmaGateway.service.ts`, `DocumentoCvdViewer.tsx`, validador público | 🔴 Sesiones y documentos firmables en memoria (`Map`); adaptador S3 pendiente |
| Ley 29733 / D.S. 003-2013-JUS | Consentimiento expreso, casilla electrónica, disociación de datos | `ConsentimientoModal`, `{DNI}@casilla.iestpsuiza.edu.pe`, consulta pública enmascarada | 🔴 El trabajo sin commitear cambia el dominio a `@iestp-suiza.edu.pe`, rompiendo pruebas (ver §9.1) |
| Directiva AGN 001-2019 / R.J. 073-2023 | Foliación F.1…N correlativa y Cuadro de Clasificación Documental | `foliado.ts`, `FoliadoDocumentoViewer`, `CcdTreeSelector` | 🟢 Implementado |
| Ley 30512 / RVM 277-2019-MINEDU | Flujos de titulación y resoluciones directorales | `src/domains/titulacion`, `resoluciones.controller.ts` | 🔴 Módulos desactivados; el store de titulación persiste en `.data/*.json` |

---

## 7. SEGURIDAD

| Control | Estado | Detalle |
|---|---|---|
| Contraseñas | 🟡 | Argon2id real (`m=65536, t=3, p=4`), pero el fallback `scrypt` se etiqueta como `$argon2id$v=19$…`: el prefijo no acredita el algoritmo |
| JWT | 🟢/🔴 | HMAC-SHA256 manual, comparación `timingSafeEqual`, expiración 900 s; no se valida el campo `alg`; secreto en `.env` |
| RBAC | 🟢/🔴 | Seis roles canónicos y guardas en backend (nuevos, sin commitear); en frontend la autoridad es `localStorage` (`sigd_rol`, `sigd_permisos`) sin verificación remota |
| CORS | 🟡 | Lista blanca en producción; en desarrollo refleja cualquier `Origin` con `Allow-Credentials: true` |
| Correlación | 🟡 | `X-Correlation-ID` propagado por `AsyncLocalStorage`; la cabecera entrante no se valida como UUID |
| Rate limiting / `helmet` | 🔴 | No instalados ni implementados |
| Identidad por cabecera | 🔴 | `x-usuario-id` aceptado cuando `ALLOW_HEADER_IDENTITY=true` (habilitado en tests) y UUID fijo con acceso amplio en casilla |
| Auditoría de acceso | 🟢 | Cada petición se inserta en bitácora WORM con IP, user-agent, status y duración |
| Secretos | 🔴 | `.env` de backend y frontend con credenciales en claro; `.env.example` documenta valores de ejemplo |

**Riesgo principal:** cualquiera que obtenga un JWT válido puede invocar rutas administrativas si el rol del token es suficiente, porque la mayoría de los guardas confían en los claims del token sin reconsultar base de datos. La nueva capa `autorizacion.ts` mitiga parcialmente esto al usar un `WeakSet` de actores verificados.

---

## 8. VERIFICACIÓN Y CALIDAD

### 8.1 Resultados ejecutados en este informe

| Comando | Resultado |
|---|---|
| `backend: npm run typecheck` | 🟢 exit 0 |
| `frontend: npm run typecheck` | 🟢 exit 0 |
| `backend: npm run test:unit` | 🔴 exit 1 — **33 suites: 27 pasan, 5 fallan, 1 omitida** · **548 pruebas: 524 pasan, 15 fallan, 9 omitidas** |
| `frontend: npm test` | 🔴 exit 1 — **58 suites: 54 pasan, 4 fallan** · **484 pruebas: 475 pasan, 9 fallan** |
| `npm run build` (ambos) | No completado en esta sesión (ejecución interrumpida) |
| E2E / Testcontainers | No ejecutado; requiere Docker y `postgres:18-alpine` |

### 8.2 Fallos backend (15)

| Suite | Fallos | Causa aparente |
|---|---:|---|
| `tests/unit/app-routes.spec.ts` | 3 | Espera HTTP 200 en rutas admin/auditoría; el nuevo guard RBAC devuelve 403 |
| `tests/unit/domains/organicore/ltree.spec.ts` | 1 | Excepción de ciclo no relanzada como `DomainError` |
| `tests/unit/domains/organicore/usuariosAdmin.test.ts` | 10 | Cambio de dominio de correo (`@iestpsuiza.edu.pe` → `@iestp-suiza.edu.pe`) y expectativas de filtros/revocación de sesiones |
| `tests/unit/domains/rutadoc/lecturas-http.spec.ts` | 1 | CCD estático esperado 200, obtenido 403 |
| `tests/unit/domains/rutadoc/migration-sync.spec.ts` | 1 | Hash SHA-256 distinto entre SQL ejecutable y entregable documental |

### 8.3 Fallos frontend (9)

| Suite | Fallos | Causa aparente |
|---|---:|---|
| `tests/unit/layouts/MainLayout.test.tsx` | 2 | La barra lateral no se monta/desmonta reactivamente con la sesión (cambio en `authStore`/`LoginPage`) |
| `tests/unit/pages/UsuariosPage.test.tsx` | 4 | Estado `INACTIVO` vs `Inactivo`, endpoint `/usuarios/:id` vs `/admin/usuarios/:id`, error RFC 7807 en 409 y validación de dominio |
| `tests/integration/m1/casillaElectronica.test.tsx` | 1 | Formato de dirección de casilla esperado `{documento}@casilla.iestpsuiza.edu.pe` |
| `tests/integration/m1/registroFormularios.test.tsx` | 2 | Flujos de registro de persona natural y jurídica no completan como se espera |

> 🟢 Correlación: 22 de los 24 fallos se concentran en las áreas tocadas por los 14 cambios sin commitear (guardas RBAC, dominio de correo institucional, sesión de login y sincronización DDL). El caso de `ltree.spec.ts` parece deuda preexistente.

### 8.4 Diferencias con las cifras documentadas

| Documento afirma | Realidad verificada |
|---|---|
| 56 endpoints | 114 registros, ~90 activos por defecto |
| 1.043 pruebas aprobadas (626 backend + 417 frontend) | 548 backend (15 fallan) + 484 frontend (9 fallan) |
| 51 tablas | 65 `CREATE TABLE` en 23 migraciones |
| 47 suites frontend | 58 suites (Vitest incluye `src/**/*.test.*`) |
| "100% PASS", "0 errores", "build 4.08 s" | Tipado 0 errores ✅; suites con fallos ❌; build no verificado en esta sesión |
| "Módulos al 100%" | 4 módulos desactivados por defecto |
| Cobertura 85%/80%/80% | README de backend admite 22,60% líneas / 27,81% funciones / 72,89% ramas |

### 8.5 Pruebas de carga

🟢 `k6/escenario-1-radicacion.js` (0→100 VU, umbral p95 < 200 ms) y `escenario-2-derivacion.js` (50 VU) existen.  
🔴 Ambos envían solo `Content-Type` a endpoints protegidos por JWT/rol (`/api/expedientes`, `/api/areas`): recibirían 401 y los umbrales fallarían. Además el payload de `/api/areas` omite el campo obligatorio `codigo`.

---

## 9. HALLAZGOS Y RECOMENDACIONES PRIORIZADAS

### 9.1 Prioridad P0 — bloqueantes

| # | Hallazgo | Acción recomendada |
|---|---|---|
| P0-1 | 24 pruebas fallan; el repositorio no está en verde | Decidir el contrato canónico de dominio de correo y de rutas admin; actualizar helper `app.helper.ts` para emitir JWT válidos con los roles que esperan las rutas; sincronizar DDL vs docs; ejecutar suites hasta 0 fallos |
| P0-2 | 14 cambios sin commitear (RBAC, login, DTO, helpers) | Confirmar o revertir en un commit atómico con mensaje descriptivo; ejecutar `npm test` en ambos paquetes antes de fusionar |
| P0-3 | Sin rate limiting ni `helmet` | Añadir `express-rate-limit` y cabeceras de seguridad, especialmente en `/auth/login`, `/auth/refresh` y `/storage/presigned-url` |
| P0-4 | Secrets reales en `.env` versionable localmente | Rotar secretos, mantener solo `.env.example`, cargar secretos desde entorno del despliegue y añadir `.env` a `.gitignore` (ya excluido, verificar) |
| P0-5 | `scrypt` etiquetado como Argon2id | Cambiar el prefijo del hash según el algoritmo real o eliminar el fallback en producción |

### 9.2 Prioridad P1 — altas

| # | Hallazgo | Acción recomendada |
|---|---|---|
| P1-1 | Sesiones y documentos firmables en `Map` | Implementar adaptador S3/Redis para `documentoFirmable.store.ts` (marcado `PROPUESTO`) y fallar cerrado si Redis no está disponible |
| P1-2 | Contratos rotos: `/auth/recuperar-password`, `/auth/restablecer-password`, callback Refirma sin `:sesionId`, Ubigeo con tres rutas documentadas vs una real | Alinear frontend y backend, o eliminar las pantallas si no están en alcance |
| P1-3 | Fallbacks hardcodeados que ocultan fallos de BD (`/admin/maestras/sede`, `/tipo-documento`, `.catch(() => rows: [])`) | Propagar error con RFC 7807 en lugar de devolver datos falsos |
| P1-4 | `OUTBOX_POLL_INTERVAL_MS` documentado vs `OUTBOX_POLL_MS` leído por `server.ts` | Unificar nombre de variable en código, `.env` y `.env.example` |
| P1-5 | Carga k6 sin autenticación | Generar JWT de prueba en el script y adjuntar `Authorization: Bearer` |
| P1-6 | Documentación con cifras falsas ("100% conforme", 1.043 tests, 56 endpoints) | Reemplazar por los datos de este informe y añadir fecha/versión a cada afirmación |
| P1-7 | Código muerto y peligroso: `Math.random()` para CUT en `ventanillaPresencial.service.ts:233`, módulos no montados | Eliminar o archivar fuera de `src/` |

### 9.3 Prioridad P2 — medianas

- Duplicidad de páginas en `src/pages/*` raíz vs carpetas enrutadas; limpiar las copias no referenciadas.
- Artefactos de desarrollo en producción: `/src/dev/folio-ejemplo.svg`, imágenes `via.placeholder.com` en el landing, catálogo TUPA local en el wizard, botón "Cargar PDF de prueba" con hash del string vacío.
- `SearchableSelect` incompleto según patrón ARIA combobox/listbox.
- `aria-live="polite"` sobre un `<section>` completo en el heatmap puede saturar lectores de pantalla.
- Falta de `ErrorBoundary` y de `prefers-reduced-motion`.
- Nomenclatura M01–M06 inconsistente entre `frontend/README.md` y `frontend/docs/README.md`.
- `flujo-validez` figura como configurable pero nunca se consulta en backend.

---

## 10. GUÍA OPERATIVA VERIFICADA

### 10.1 Arranque rápido

```bash
# Raíz
npm install:all                 # instala raíz + backend + frontend
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
docker compose up -d            # 5 servicios

# Sin Docker (host)
npm run db:up                   # solo PostgreSQL
cd backend && npm run dev       # http://localhost:3000
cd frontend && npm run dev      # http://localhost:5173
```

### 10.2 Comandos de verificación

```bash
npm run typecheck               # raíz: backend + frontend
npm test                        # raíz: unitarias de backend + frontend
cd backend && npm run test:e2e  # Testcontainers (Docker requerido)
cd backend && npm run worker:outbox
cd backend && npm run load:radicacion
```

### 10.3 Endpoints de salud

- `GET http://localhost:3000/health` → `{ status: 'ok', estado: 'UP', servicio: 'SIGD Backend', timestamp }`
- `GET http://localhost:3000/ready` → 200 si PostgreSQL responde, 503 en caso contrario.
- MinIO: API `http://localhost:9000`, consola `http://localhost:9002`.

---

## 11. ANEXO: DISCREPANCIAS DOCUMENTALES DETALLADAS

| Documento | Afirmación | Evidencia real |
|---|---|---|
| `README.md` raíz | React 19, Express 5, PostgreSQL 18, MinIO, Redis | 🟢 Correcto |
| `README.md` raíz | "626 pruebas backend, 417 frontend, 100% aprobadas" | 🔴 548 backend (15 fallan), 484 frontend (9 fallan) |
| `README.md` raíz | PostgreSQL en puerto 5432 | 🔴 Compose publica 5434 por defecto |
| `INFORME_AUDITORIA_...md` | "Conformidad plena, CLEAN, cero fachadas" | 🔴 Persisten stores en memoria, fallbacks y simulaciones visibles |
| `PLAN_CONMUTACION_...md` | "33/33 aserciones smoke, cero deficiencias" | 🟡 No reproducido en esta sesión |
| `frontend/README.md` | Node ≥24.19, Zod 3, Zustand, react-pdf, ErrorBoundary | 🔴 `package.json`: Node ≥20, Zod 4.6.2, sin Zustand/react-pdf/ErrorBoundary |
| `frontend/README.md` | Paleta en `tailwind.config.ts` | 🔴 Tailwind v4 no carga ese archivo; tokens en `src/styles/theme.css` |
| `backend/README.md` | `npm start` → `dist/server.js` | 🔴 `package.json` → `dist/src/server.js` |
| `backend/README.md` | `GET /api/v1/realtime/events` | 🔴 Ruta real: `/api/v1/realtime/stream` |
| `backend/README.md` | Cobertura 85%/80% | 🔴 README admite 22,60% / 27,81% / 72,89% |

---

## 12. DICTAMEN FINAL

El SIGD **cumple sustancialmente con su propósito arquitectónico y funcional**: cuenta con los mecanismos técnicos exigidos por el bloque de legalidad peruana y una estructuración modular coherente entre frontend y backend. No obstante, **no puede emitirse un dictamen de conformidad plena** en la fecha de este informe porque:

1. Las suites automatizadas presentan **24 fallos activos** y el árbol de trabajo contiene cambios sin validar.
2. La documentación rectora contiene **afirmaciones cuantitativas no reproducibles**.
3. Existen **riesgos de seguridad y continuidad** (sin rate limiting, secretos en claro, almacenamiento efímero de firma y fallbacks que enmascaran errores).

**Recomendación institucional:** ejecutar el plan P0 completo, repetir la verificación descrita en §10.2 y solo entonces actualizar los documentos de certificación con cifras auditadas. Una vez cerradas esas brechas, el sistema quedaría en condición de propuesta de despliegue en el entorno de la DRE Ucayali / MINEDU.

---

*Informe elaborado el 27 de noviembre de 2026 sobre el estado observable del repositorio. Las cifras de ejecución corresponden a ese estado exacto; cualquier commit posterior debe regenerar este documento.*
