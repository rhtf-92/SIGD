# Guía de Exposición y Trazabilidad de Diagramas UML — SIGD IESTP «SUIZA»

**Rama de referencia:** `B_GERIC`  
**Propósito:** Material visual editable en **PlantUML** para exposición académica del **Sistema Integral de Gestión Documentaria (SIGD)** del IESTP «SUIZA», reflejando estrictamente la arquitectura monolítica modular, flujos FSM, doble contexto, entrega digital SMTP, recojo presencial y hallazgos reales confirmados por la auditoría multiagente previa.

---

## Estado de Generación de Archivos (PlantUML / SVG / PNG)

| Archivo Fuente (`.puml`) | Contenido | SVG / PNG en este entorno |
|---|---|---|
| [`01a_casos_uso_personal_ciudadania.puml`](./01a_casos_uso_personal_ciudadania.puml) | Casos de Uso 1A — Ciudadanía, Vínculos Académicos y Contexto Personal | Pendiente de render local *(ver nota abajo)* |
| [`01b_casos_uso_institucional_gobierno.puml`](./01b_casos_uso_institucional_gobierno.puml) | Casos de Uso 1B — Contexto Institucional, Operación y Gobierno RBAC | Pendiente de render local *(ver nota abajo)* |
| [`02_actividades_certificado_ingles.puml`](./02_actividades_certificado_ingles.puml) | Actividades con Carriles — Procedimiento *Certificado de Inglés* (`p1-fila-06`) | Pendiente de render local *(ver nota abajo)* |
| [`03_secuencia_externo_entrega_digital.puml`](./03_secuencia_externo_entrega_digital.puml) | Secuencia — Ciudadano Sin Cuenta con Verificación OTP y Entrega Digital SMTP | Pendiente de render local *(ver nota abajo)* |
| [`04_componentes_arquitectura_sigd.puml`](./04_componentes_arquitectura_sigd.puml) | Componentes por Capas — Frontend React, Backend Express Modular e Infraestructura | Pendiente de render local *(ver nota abajo)* |

### Dependencias faltantes para exportar `.svg` y `.png` en alta resolución

En la verificación del entorno actual se comprobó:
- `java`: **Presente** (`java version "1.8.0_111"`).
- `plantuml` (`plantuml.jar` / CLI): **No encontrado** en `PATH` ni en extensiones locales.
- `dot` (**Graphviz**): **No encontrado** en `PATH` (requerido por PlantUML para el trazado de Casos de Uso, Actividades y Componentes).

Para generar los **SVG** y **PNG de alta resolución** en diapositivas 16:9 una vez instalados Graphviz (`winget install Graphviz.Graphviz`) y `plantuml.jar`:

```powershell
# Exportar todos los .puml a SVG vectorial (ideal para PowerPoint/Figma/Google Slides)
java -DPLANTUML_LIMIT_SIZE=8192 -jar C:\herramientas\plantuml.jar -charset UTF-8 -tsvg docs\exposicion\uml\*.puml

# Exportar todos los .puml a PNG de alta resolución (escala 300 DPI equivalente con scale 2)
java -DPLANTUML_LIMIT_SIZE=8192 -jar C:\herramientas\plantuml.jar -charset UTF-8 -tpng -Sdpi=300 docs\exposicion\uml\*.puml
```

---

## Diagrama 1A y 1B — Casos de Uso (Dividido para Máxima Legibilidad)

Se dividió en **dos diagramas complementarios** para evitar saturación visual y cruces excesivos manteniendo todos los actores y casos reales:
- **`01a_casos_uso_personal_ciudadania.puml`**: Actores sin habilitación institucional y uso en `CONTEXTO PERSONAL`.
- **`01b_casos_uso_institucional_gobierno.puml`**: Actores internos habilitados laboralmente en `CONTEXTO INSTITUCIONAL` y roles de gobierno.

### 1. Qué representa
El modelo de identidad y privilegios del SIGD separando estrictamente **Persona / Cuenta / Vínculo Académico / Contexto Personal** (1A) de **Habilitación Institucional / Rol Operativo / Ámbito Delegado / Gobierno** (1B). Demuestra gráficamente que ser *Postulante*, *Estudiante Activo*, *Egresado* o *Titulado* (e incluso *Docente* o *Administrativo* mientras navegan en modo personal) no concede acceso a bandejas institucionales, y que una persona con vínculo académico (ej. un *Egresado*) solo entra a operar Mesa de Partes si recibe una `habilitacion_institucional` temporal o permanente (`UC-11 -> UC-12..19`).

### 2. Qué componentes aparecen
- **Actores (1A):** `Ciudadano Externo (Sin Cuenta)`, `Ciudadano Registrado`, `Postulante`, `Estudiante Activo`, `Egresado`, `Titulado`, `Docente (Contexto Personal)`, `Administrativo (Contexto Personal)`. *(Sin herencias falsas entre actores).*
- **Casos de Uso (1A):** `UC-01` Registro, `UC-02` Login Argon2id + JWT (`ctx`/`tv`), `UC-03` Mesa de Partes Digital + `UC-03a` OTP SMTP (`<<extend>>`), `UC-04` Pago TUPA, `UC-05` Consulta CUT + DNI, `UC-06` Ticket PDF presencial, `UC-07` Entrega Digital Segura, `UC-08` Recojo Presencial, `UC-09` Mis Trámites y Subsanación, `UC-10` Casilla Electrónica, `UC-11` Cambio a Contexto Institucional.
- **Actores (1B):** `Mesa de Partes`, `Tesorero (TESORERIA)`, `Secretario SDA`, `Especialista`, `Director`, `Administrador (Ámbito Delegado)` y `Superadministrador (Gobierno Global)`.
- **Casos de Uso (1B):** `UC-12` a `UC-19` Operación ventanilla, FSM RutaDoc, dictamen técnico, firma/CVD y entrega/reemisión de tickets; `UC-20` a `UC-21` Tesorería y devoluciones con segregación de 3 roles; `UC-22` a `UC-26` Buscador por documento, alta con habilitación opcional, verificación de vínculos, revocación con `tv+1`, suspensión de cuenta separada, TUPA en 3 etapas y auditoría global.

### 3. Cómo explicarlo ante el profesor (45–60 segundos)
> *"Nuestro modelo de Casos de Uso refleja una decisión arquitectónica central del SIGD: separar quién eres como persona de qué cargo ejerces temporalmente. En el diagrama 1A vemos que ciudadanos externos, postulantes, estudiantes, egresados e incluso docentes o administrativos en contexto personal comparten únicamente trámites propios, casilla electrónica y seguimiento por CUT sin ver bandejas internas. En el diagrama 1B mostramos el paso a Contexto Institucional mediante una habilitación vigente: por ejemplo, un egresado contratado temporalmente en Mesa de Partes conserva su cuenta personal e historial, pero mientras dure su habilitación atiende ventanilla o entregas presenciales; al revocar su cargo, incrementamos `token_version` para invalidar su sesión laboral en segundos sin cerrar su cuenta personal. Además distinguimos al Administrador delegado en su ámbito del Superadministrador de gobierno global."*

### 4. Archivos y módulos reales del repositorio que lo respaldan
- [`backend/src/domains/identicore/auth.router.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/auth.router.ts) (`resolverCapacidadesUsuario`, `/login`, `/contexto`, `/refresh`, `/me`).
- [`backend/src/core/auth/session-revocation.guard.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/auth/session-revocation.guard.ts) (`validarEstadoSesionJwt`).
- [`backend/src/domains/organicore/habilitacionPrivilegios.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/organicore/habilitacionPrivilegios.service.ts) (`buscarPersonaPorDocumento`, `otorgarHabilitacion`, `cambiarEstadoHabilitacion`, `cambiarEstadoCuentaSeparado`, `validarJerarquiaYDelegacion`).
- [`backend/migraciones/53_sigd_ticket_reemision_y_habilitacion_privilegios.sql`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/53_sigd_ticket_reemision_y_habilitacion_privilegios.sql).
- [`frontend/src/components/administracion/NuevoUsuarioModal.tsx`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/administracion/NuevoUsuarioModal.tsx) y [`frontend/src/components/administracion/UsuarioPrivilegiosModal.tsx`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/administracion/UsuarioPrivilegiosModal.tsx).

### 5. Qué está implementado
- Separación en base de datos de `persona`, `cuenta_usuario` (`token_version`, `condicion_actor`, `estado_cuenta`), `vinculo_institucional` y `habilitacion_institucional`.
- Alta sin duplicar persona (`buscar-persona`), habilitación opcional desde UI/backend, revocación con `tv+1` preservando cuenta/vínculos/expedientes y separación de `Suspender cuenta completa`.
- Jerarquía básica entre `ADMINISTRADOR` y `SUPERADMINISTRADOR` en `habilitacionPrivilegios.service.ts` y exclusión de `ADMINISTRADOR` de autoridad correctiva directa en `derivaciones.controller.ts`.

### 6. Qué sigue pendiente de fortalecimiento (Auditoría Multiagente)
- **Críticos:** Siguen montadas rutas en `backend/src/referencia/expediente.router.ts` sin autenticación (con bypass de `ADMINISTRADOR` y FSM), y las rutas de `resoluciones.controller.ts`, `docucore.router.ts` y `firma.controller.ts` (`/invocar-refirma`) no aplican guardias JWT/RBAC.
- **Altos:** `tesoreria.router.ts`, `casilla.router.ts`, `storage.router.ts`, `auth.guard.ts` y varias rutas de `tramicore` aún no invocan `validarEstadoSesionJwt`; `AuthorizationService` mezcla `rolesDeclarados` del JWT y omite validar `habilitacion_institucional`; `PUT /admin/usuarios/:id` no valida `areasPermitidas` ni sincroniza `habilitacion_institucional`; y `POST /auth/refresh` fuerza contexto `INSTITUCIONAL`.

---

## Diagrama 2 — Actividades con Carriles (`02_actividades_certificado_ingles.puml`)

### 1. Qué representa
El flujo completo de punta a punta del procedimiento TUPA **Certificado de Inglés (`p1-fila-06`)** repartido en los 7 responsables reales del SIGD, desde la presentación ciudadana hasta la entrega efectiva acreditada, respetando estrictamente la máquina de estados congelada (`rutadoc.fsm.ts`) y diferenciando `RESUELTO`, `DOCUMENTO DISPONIBLE`, `NOTIFICADO` y `ENTREGADO`.

### 2. Qué componentes aparecen
- **Carriles:** `Ciudadano`, `Mesa de Partes`, `Tesorería`, `Secretaría SDA`, `Especialista`, `Dirección`, `Sistema de Entrega`.
- **Estados FSM reales:** `REGISTRADO`, `RECEPCIONADO`, `EN_CALIFICACION`, `OBSERVADO`, `SUBSANADO`, `DERIVADO`, `EN_REVISION`, `EN_FIRMA`, `RESUELTO` (y referencia a `ARCHIVADO`).
- **Compuertas de decisión:** `¿Requiere pago?`, `¿Pago confirmado?`, `¿Requisitos completos?`, `¿Dictamen favorable?`, `¿Documento final emitido y PDF físico existe en MinIO?`, `¿Entrega digital o presencial?` (subdividida en Casilla vs `DIGITAL_EMAIL` vs `RECOJO_PRESENCIAL`), `¿Documento entregado?`.

### 3. Cómo explicarlo ante el profesor (45–60 segundos)
> *"Este diagrama sigue un trámite real de Certificado de Inglés (`p1-fila-06`) con arancel oficial de S/ 100.00. Empieza cuando el ciudadano radica y la máquina de estados bloquea cualquier derivación si Tesorería no ha confirmado el pago (`409 PAGO_PENDIENTE`). Mesa de Partes recepciona y califica requisitos (`EN_CALIFICACION`); si faltan documentos pasa a `OBSERVADO` hasta su subsanación; si está completo, deriva a Secretaría SDA (`DERIVADO -> EN_REVISION`), quien asigna al Especialista de turno sin permitir autoatención. El Especialista emite dictamen técnico, pero la FSM impide que eleve a firma directamente: solo Secretaría eleva a Dirección (`EN_FIRMA`), donde se firma digitalmente, se sube el PDF a MinIO con CVD y el expediente pasa a `RESUELTO`. A partir de ahí distinguimos cuatro hitos: `RESUELTO` es el cierre del trámite; `DOCUMENTO DISPONIBLE` exige comprobar físicamente el archivo en MinIO; `NOTIFICADO` indica puesta a disposición en Casilla, envío SMTP aceptado o ticket presencial emitido; y `ENTREGADO` solo se marca cuando el titular firma acuse, descarga con DNI o recoge en ventanilla física."*

### 4. Archivos y módulos reales del repositorio que lo respaldan
- [`backend/src/domains/rutadoc/rutadoc.fsm.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.fsm.ts) (`ESTADOS_RUTADOC`, `EVENTOS_RUTADOC`, `TRANSICIONES_RUTADOC`).
- [`backend/src/domains/rutadoc/derivaciones.controller.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts) y [`backend/src/domains/rutadoc/derivaciones.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts).
- [`backend/src/domains/tramicore/tupa.catalogo-reglas.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tupa.catalogo-reglas.ts).
- [`backend/src/domains/tesoreria/tesoreria.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tesoreria/tesoreria.service.ts).
- [`backend/src/domains/tramicore/entregaExterna.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts) y [`backend/src/domains/tramicore/consultaPublica.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/consultaPublica.service.ts).

### 5. Qué está implementado
- Los 10 estados congelados de `TRANSICIONES_RUTADOC`, trazas WORM en `sigd_rut.movimiento_tramite`, bloqueo de derivación por pago/requisitos y validación de etapa técnica + asignación antes de `ENVIAR_A_FIRMA`.
- Selección de modalidad `CASILLA_CUENTA`, `DIGITAL_EMAIL` o `RECOJO_PRESENCIAL` en Mesa de Partes Digital (permitiendo recojo sin correo).
- Ticket presencial `REC-SUIZA-...`, PDF imprimible con QR sin PII, entrega física a titular/representante con carta poder y bloqueo `409` contra entregas duplicadas.

### 6. Qué sigue pendiente de fortalecimiento (Auditoría Multiagente)
- **Altos:** `GET /ticket-recojo/pdf` aún no valida modalidad ni `HeadObject` en MinIO (y `asegurarTicketPresencial` reemite automáticamente tras `ANULADO`); `registrarEntregaPresencial` no verifica físicamente MinIO antes de entregar; `ventanillaPresencial.service.ts` no registra modalidad inicial en `expediente_entrega_configuracion`; y `resoluciones.service.ts` escribe PDF previo sin firma bajo la ruta `firmados/`.
- **Medios/Frontend:** `TicketRecojoComprobante.tsx` carece de `data-print-target` en `@media print`, y `evaluarElegibilidadDerivacion` omite `regla_condicional` / `estado_homologacion` en requisitos documentales.

---

## Diagrama 3 — Secuencia (`03_secuencia_externo_entrega_digital.puml`)

### 1. Qué representa
La interacción cronológica exacta (mensajes síncronos `->` vs eventos asíncronos `->>`) para un **ciudadano externo sin cuenta SIGD** que radica en Mesa de Partes Digital eligiendo **`DIGITAL_EMAIL`** y termina descargando su resolución firmada mediante enlace temporal tras validación de identidad.

### 2. Qué componentes aparecen
Los 10 participantes reales: `Ciudadano (Sin Cuenta)`, `React (SPA)`, `API Express`, `TramiCore`, `PostgreSQL`, `RutaDoc (FSM)`, `DocuCore (Firma)`, `MinIO (S3)`, `Outbox Worker`, `SMTP / Gmail`.

### 3. Cómo explicarlo ante el profesor (45–60 segundos)
> *"Aquí mostramos cómo un ciudadano sin usuario SIGD recibe su documento oficial con seguridad de extremo a extremo. Primero, en React solicita un código OTP que TramiCore hashea en PostgreSQL y envía por SMTP/Gmail para verificar que el correo le pertenece antes de radicar. Al enviar el trámite, TramiCore guarda adjuntos y Cargo en MinIO, emite el CUT y deja configurada la entrega `DIGITAL_EMAIL` sin crear cuenta de acceso. Tras el flujo interno en RutaDoc y la firma en DocuCore, el expediente cambia a `RESUELTO` e inserta un evento en `evento_outbox`. De forma asíncrona, `OutboxWorker` procesa el evento, verifica físicamente con `HeadObject` que el PDF existe en MinIO, genera un enlace temporal de un token hasheado SHA-256 válido 72 horas y lo envía por SMTP marcando `ACEPTADO_SMTP` — dejando explícito en el sistema que envío aceptado no significa entrega ni lectura. Finalmente, el ciudadano abre `/entrega-segura/:token`, valida su DNI contra PostgreSQL y descarga el PDF mediante una URL prefirmada temporal directa de MinIO."*

### 4. Archivos y módulos reales del repositorio que lo respaldan
- [`frontend/src/pages/tramite/MesaPartesDigitalPage.tsx`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx) y [`frontend/src/pages/tramite/EntregaSeguraPage.tsx`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/EntregaSeguraPage.tsx).
- [`backend/src/domains/tramicore/mesaPartesDigital.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/mesaPartesDigital.service.ts) y [`backend/src/domains/tramicore/entregaExterna.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts).
- [`backend/src/audit/outbox-worker.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/outbox-worker.ts) y [`backend/src/audit/despachador-notificaciones.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts).
- [`backend/src/core/notifications/smtp.service.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/notifications/smtp.service.ts).

### 5. Qué está implementado
- Envío OTP real vía Nodemailer TLS, verificación e historial en `sigd_tra.verificacion_correo_contacto`.
- Almacenamiento únicamente del hash SHA-256 del token de descarga en `sigd_tra.entrega_enlace_temporal`, verificación obligatoria del documento del titular y generación de URL prefirmada S3 de corta duración (900 s).
- Separación explícita en `ConsultaPublicaService` entre `ACEPTADO_SMTP` (`ENVIADO_SMTP_SIN_CONFIRMAR_LECTURA`) y descarga confirmada.

### 6. Qué sigue pendiente de fortalecimiento (Auditoría Multiagente)
- **Alto (Frontend contrato `ApiHttpError`):** `EntregaSeguraPage.tsx` (y otros 4 módulos UI) inspecciona `err?.response?.status` en vez de `ApiHttpError`, impidiendo mostrar correctamente `410 ENLACE_CADUCADO`. Además `EnlaceCaducadoError` no extiende `AppError` en `tramites.controller.ts`.
- **Altos/Medios Entrega & Outbox:** Si se cambia la modalidad desde `DIGITAL_EMAIL` hacia `RECOJO_PRESENCIAL`, los enlaces temporales previos siguen activos; `solicitarVerificacionCorreo` carece de rate-limit y el token OTP confirmado no se invalida tras el primer uso; y `OutboxWorker` no usa columna `proximo_intento_en` (lo que ante error SMTP transitorio puede duplicar `entrega_enlace_temporal`).

---

## Diagrama 4 — Componentes por Capas (`04_componentes_arquitectura_sigd.puml`)

### 1. Qué representa
La arquitectura física y lógica real del SIGD: una **SPA React** comunicada vía REST/SSE con un **backend monolítico modular en Express 5** dividido en dominios internos cohesivos (`IdentiCore`, `OrganiCore`, `TramiCore`, `RutaDoc`, `DocuCore`, `Tesorería`, `CoreLink/Core` y `Audit/Outbox`), respaldado por **PostgreSQL, Redis, MinIO y SMTP**. Se evita expresamente dibujarlos como microservicios separados porque comparten proceso, pool de conexiones y memoria.

### 2. Qué componentes aparecen
- **Frontend (`frontend/`):** `AppRouter`, `authStore` (Zustand, doble contexto), `apiClient` (Axios + `ApiHttpError`), módulos públicos/ciudadanos y módulos operativos/administrativos.
- **Backend Express (`backend/src/`):** Gateway/middlewares HTTP (`app.ts`, JWT, `session-revocation.guard`, `AuthorizationService`, `ErrorMiddleware`, `RateLimiter`), 7 módulos/dominios de negocio internos + capa de eventos `audit/` (`OutboxWorker`, `DespachadorNotificaciones`, `BridgeNotificacion`, `BitacoraAuditoriaRepository`).
- **Infraestructura y Externos:** `PostgreSQL` (6 esquemas lógicos + triggers WORM), `Redis 7` (rate-limit Lua, sesiones firma 300 s `GETDEL`), `MinIO S3`, `SMTP/Gmail`, `ReFirma/DNIe` y `Pasarela TAYPI`.

### 3. Cómo explicarlo ante el profesor (45–60 segundos)
> *"El SIGD sigue una arquitectura de monolito modular en tres capas. Arriba tenemos una SPA en React 19 con TypeScript y Zustand que gestiona el doble contexto personal/institucional. En el centro opera un único servidor Express 5 organizado por dominios aislados lógicamente —IdentiCore para identidad y casilla, OrganiCore para habilitaciones y jerarquía, TramiCore para TUPA, mesa de partes y entregas, RutaDoc para el flujo FSM, DocuCore para resoluciones y firma, y Tesorería para cobros y conciliación— más un subsistema interno de Outbox y notificaciones en tiempo real. Abajo persiste PostgreSQL con 6 esquemas e inmutabilidad WORM en movimientos y firmas, Redis para sesiones efímeras y rate-limit, MinIO para documentos PDF con URLs prefirmadas, y Nodemailer SMTP para notificaciones externas."*

### 4. Archivos y módulos reales del repositorio que lo respaldan
- [`backend/src/server.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/server.ts) y [`backend/src/app.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/app.ts).
- Directorios de dominio: `backend/src/domains/{identicore,organicore,tramicore,rutadoc,docucore,tesoreria,corelink}/`, `backend/src/core/{auth,cache,notifications,realtime,storage}/` y `backend/src/audit/`.
- [`frontend/src/routes/AppRouter.tsx`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/routes/AppRouter.tsx), [`frontend/src/stores/authStore.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/stores/authStore.ts) y [`frontend/src/api/client.ts`](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/api/client.ts).

### 5. Qué está implementado
- Separación de dominios en rutas `/api/v1/*`, PostgreSQL particionado lógicamente por esquema, Outbox transaccional con `LISTEN/NOTIFY` + polling, `RedisFirmaSessionStore` + `s3/MinIO` SigV4 presigned URLs, webhook HMAC TAYPI y transporte SMTP real.
- Compilación y suites en verde tras los últimos cambios (Backend `tsc` + `96/97` suites unitarias + integración A–S; Frontend `tsc` + `vite build` + `108/109` suites).

### 6. Qué sigue pendiente de fortalecimiento (Auditoría Multiagente)
- **Despliegue y Producción (`server.ts` / RAM / Rollback):** `server.ts` ejecuta `spawn` de Vite dev-server sin guardia `NODE_ENV`; `InMemoryAlmacenDocumentosFirmables` y `pendingCvdPorDocId` residen en RAM (romperían en múltiples réplicas); `callbackRefirma.service.ts` tiene un nombre de columna incorrecto (`id_documento_adjunto`); `GET /ventanilla/cargo/:cut` falla en SQL y no tiene auth; y el rollback de Migración 53 omite restaurar `UNIQUE(expediente_id)`.
- **WORM y Consistencia Transversal:** Faltan triggers WORM sobre `ticket_recojo_auditoria` y `habilitacion_auditoria` (Migración 53) y evitar silenciar errores con `.catch(() => undefined)` al auditar; falta además estandarizar `ModalBase`, menú móvil/desktop en `HeaderInstitucional` y `generaExpediente` en `TupaAdminPage`.
