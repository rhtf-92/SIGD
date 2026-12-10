# WORKING-CONTEXT.md (SIGD 2026 - IESTP Suiza)

> **Proyecto:** Sistema Integral de Gestión Documentaria (SIGD) — IESTP "Suiza" (Pucallpa, Ucayali)  
> **Rama de Trabajo:** `B_GERIC`  
> **Commit Base Certificado:** `9bc201e74bd8a99af66dca350814d31af13ca25e`  
> **Fecha de Actualización:** 24 de Octubre de 2026

---

## 1. Stack Tecnológico Canónico
- **Runtime:** Node.js v24.17.0 (LTS Iron).
- **Backend:** Express 5.1, TypeScript 5 (NodeNext ESM), PostgreSQL (`pg` 8.14) con conexión a Docker PostgreSQL 18.6 (`sigd_prueba` en puerto 5432 / WSL2 IP `172.20.157.19:5432`), Redis 7, MinIO S3 API.
- **Frontend:** React 18, Vite 6.4, TypeScript 5, Tailwind CSS, TanStack Query 5, React Router DOM 6.
- **Criptografía y Autenticación:** Argon2id nativo (`m=65536, t=3, p=4`), JWT nativo HMAC-SHA256 (`src/core/auth/jwt.service.ts`).

---

## 2. Segmentación Modular y Matriz RBAC Canónica

### 2.1 Roles Canónicos (7)
1. `CIUDADANO`
2. `MESA_PARTES`
3. `ESPECIALISTA`
4. `SECRETARIO`
5. `DIRECTOR`
6. `ADMINISTRADOR`
7. `TESORERIA`

### 2.2 Segmentación de Rutas y Destinos Post-Login
- **Módulos Públicos (Sin JWT):**
  - `/` (Inicio)
  - `/login` (Iniciar Sesión)
  - `/registro` (Registro Ciudadano)
  - `/consulta` y `/consulta/:cut` (Consulta Pública con minimización de datos Ley 29733)
  - `/validador-cvd` (Verificador público de Código de Verificación Digital)
  - `/flujo-validez-legal` (Centro de Coordinación Módulo 04)
  - `/acceso-denegado` (Página de bloqueo)
- **Ciudadano Autenticado (`CIUDADANO`):**
  - Destino post-login: `/tramite`
  - `/tramite` (Mesa de Partes Virtual 24/7)
  - `/mis-expedientes` (Consulta estricta de expedientes propios, endpoint `/api/v1/tramites/mis-expedientes` protegido contra BOLA)
  - `/casilla` (Casilla Electrónica Ciudadana)
- **Mesa de Partes (`MESA_PARTES`):**
  - Destino post-login: `/tramite/ventanilla-presencial`
  - `/tramite/ventanilla-presencial` (Ventanilla física presencial, búsqueda de ciudadano y ticket térmico)
  - `/expedientes` y `/expedientes/:id` (Bandeja institucional y generación de orden de pago)
- **Tesorería (`TESORERIA`):**
  - Destino post-login: `/tesoreria`
  - `/tesoreria` (Bandeja de órdenes, cobro Efectivo con vuelto, Yape asistido, emisión de recibos oficiales)
- **Especialista (`ESPECIALISTA`):**
  - Destino post-login: `/expedientes`
  - `/expedientes` y `/expedientes/:id` (Revisión y derivación)
- **Secretario (`SECRETARIO`):**
  - Destino post-login: `/expedientes`
  - `/expedientes` y `/expedientes/:id` (Derivación y acumulación)
- **Director (`DIRECTOR`):**
  - Destino post-login: `/reportes/dashboard`
  - `/reportes` y `/reportes/dashboard` (Tablero Directivo Ejecutivo)
  - `/expedientes` y `/expedientes/:id` (Supervisión institucional)
- **Administrador (`ADMINISTRADOR`):**
  - Destino post-login: `/administracion`
  - `/administracion/*` (Panel de Administración)
  - `/calendarizacion-institucional` (Calendario Laboral)
  - `/tesoreria` (Control institucional de órdenes)
  - `/expedientes` y `/expedientes/:id`
  - `/tramite/ventanilla-presencial`
  - `/reportes/dashboard`

---

## 3. Cuentas de Laboratorio Idempotentes (`npm run seed:lab`)
- `ciudadano_demo` (`CIUDADANO`, Área: N/A) -> Contraseña: `CiudadanoDemo#2026` (Variable: `LAB_CIUDADANO_PASSWORD`)
- `mesa_partes_demo` (`MESA_PARTES`, Área: `DIR`) -> Contraseña: `MesaPartesDemo#2026` (Variable: `LAB_MESA_PARTES_PASSWORD`)
- `especialista_demo` (`ESPECIALISTA`, Área: `SDA`) -> Contraseña: `EspecialistaDemo#2026` (Variable: `LAB_ESPECIALISTA_PASSWORD`)
- `secretario_demo` (`SECRETARIO`, Área: `SDA`) -> Contraseña: `SecretarioDemo#2026` (Variable: `LAB_SECRETARIO_PASSWORD`)
- `director_demo` (`DIRECTOR`, Área: `DIR`) -> Contraseña: `DirectorDemo#2026` (Variable: `LAB_DIRECTOR_PASSWORD`)
- `administrador_demo` (`ADMINISTRADOR`, Área: `DIR`) -> Contraseña: `AdministradorDemo#2026` (Variable: `LAB_ADMINISTRADOR_PASSWORD`)
- `tesoreria_demo` (`TESORERIA`, Área: `DIR`) -> Contraseña: `TesoreriaDemo#2026` (Variable: `LAB_TESORERIA_PASSWORD`)

Salvaguradas: Aborta inmediatamente si `NODE_ENV === 'production'`.

---

## 4. Reglas Críticas de Seguridad
1. **BOLA Protection:** Prohibida la inyección de `idPersona` en queries/bodies de `/api/v1/tramites/mis-expedientes`. Se resuelve exclusivamente desde `claims.sub` en la cuenta de usuario.
2. **Storage Download:** Prohibido abrir `GET /api/v1/storage/download/:bucket/:key` como endpoint público general; debe conservar salvaguardas BOLA y autorización estricta.
3. **Fail-Closed Frontend:** Rutas no autorizadas redirigen inmediatamente a `/acceso-denegado` o `/login`.
4. **Contexto de Login al solicitar acceso TUPA:** Al navegar desde `/solicitud-acceso-tupa` se propaga `intent=SOLICITAR_ACCESO_TUPA` y `from=/solicitud-acceso-tupa`.
   - `CIUDADANO`: Retorna a `/solicitud-acceso-tupa` conservando sesión para completar la solicitud.
   - Cuentas Institucionales (`ADMINISTRADOR`, `MESA_PARTES`, `DIRECTOR`, `SECRETARIO`, `ESPECIALISTA`): No redirigen a su panel habitual ni crean solicitudes; despliegan la pantalla informativa "Acceso institucional detectado" con opciones directas hacia `/tupa` y `/`.
   - Backend Fail-Closed: Los endpoints `POST /api/v1/tramites/tupa/acceso/solicitar` y `/solicitudes` bloquean de forma determinista la creación desde cuentas institucionales con HTTP 400 y código `TUPA_ACCESS_ALREADY_GRANTED_BY_ROLE`.

---

## 5. Doble Representación Canónica del TUPA 2026
1. **Copia Oficial Escaneada (Respaldo Documental en MinIO/S3):**
   - Archivo físico: `sigd-expedientes` key `tupa/2026/TUPA_2026_OFICIAL.pdf` (1,375,801 bytes, SHA-256: `4642d10722bd0b027f41215c2f5f4a05c9ef6992cd0d987e44c6edc1f4d6560f`).
   - La base de datos (`sigd_doc.tupa_version`) almacena únicamente metadatos: storage key, nombre, checksum SHA-256, mime, tamaño y cargador.
   - Migración 17 aditiva (`17_sigd_tupa_documento_oficial.sql`) y bitácora de auditoría histórica inmutable (`sigd_doc.tupa_documento_oficial_historial`).
   - El reemplazo solo actualiza el archivo en MinIO y genera una traza en la bitácora sin afectar la BD relacional.
2. **Catálogo Estructurado (Base de Datos PostgreSQL):**
   - 72 entradas estructuradas independientes (18 con CUT/Expediente, 49 solicitudes no documentarias SOL, 5 internas).
   - Utilizado directamente por Mesa de Partes Virtual y Ventanilla Presencial.
3. **Gestión en `/administracion/tupa` (4 Pestañas):**
   - `[Resumen]`: Métricas consolidadas (72 total, 18 CUT, 49 SOL, 5 internas), principio de doble representación y estado de vinculación.
   - `[Copia oficial]`: Metadatos documentales, integridad SHA-256 con botón copiar, botones `[Ver PDF]` (visor modal) y `[Descargar PDF]` (URL prefirmada), botón `[Reemplazar copia oficial]` (exclusivo `ADMINISTRADOR` con motivo y auditoría) y bitácora histórica.
   - `[Catálogo estructurado]`: Buscador, filtros y tabla de 72 procedimientos con edición en borrador.
   - `[Historial de versiones]`: Navegación entre versiones históricas/vigente y modal para nueva versión borrador.

---

## 6. Módulo de Tesorería y Control de Pagos TUPA
1. **Tabla y Correlativos Atómicos:**
   - Tabla `sigd_tra.orden_pago` con secuencias de BD `seq_orden_pago_correlativo` (`PAG-YYYY-NNNNNN`) y `seq_recibo_pago_correlativo` (`REC-YYYY-NNNNNN`).
   - Rol institucional canónico `'TESORERIA'` en `sigd_org.rol_sistema` y RBAC frontend (`ROLES_TESORERIA`).
2. **Integración con FSM y Derivación:**
   - Trámites TUPA con arancel (`costo > 0`): derivación bloqueada deterministamente con HTTP 409 `PAGO_PENDIENTE` si no existe pago confirmado.
   - Trámites de control gratuitos (`costo = 0`): derivación habilitada inmediatamente sin requerir orden de pago.
3. **Caja y Recaudación:**
   - Cobro en Efectivo con cálculo en tiempo real de vuelto y validación de monto recibido.
   - Cobro digital asistido por Yape con verificación de número de operación y QR institucional.
   - Emisión de comprobante oficial de caja con trazabilidad inmutable, outbox event `PAGO_CONFIRMADO` y bitácora de auditoría.
4. **Atención Presencial:**
   - Búsqueda administrativa de administrados por Tipo + Número de documento (`/api/v1/mesa-partes/personas/buscar`) reservada a `MESA_PARTES` y `ADMINISTRADOR`, con minimización de datos y checkbox de verificación de documento físico.
5. **Cierre Funcional Pre-Demo y Herramientas:**
   - Reset de base de datos de desarrollo mediante herramienta `backend/src/tools/reset-demo-dev.ts` (`npm run db:reset-demo`) con bypass controlado de triggers WORM (`DISABLE TRIGGER ALL`), preservación intacta del catálogo TUPA 2026 (72 procedimientos) y cuentas institucionales/demo, reiniciando correlativos a 1 (`EXP-2026-000001`, `PAG-2026-000001`, `REC-2026-000001`).
   - Activo personal QR Yape (`yape-qr-demo.png`) integrado bajo `frontend/public/local-assets/` y excluido estrictamente en `.gitignore` mediante configuración de entorno `VITE_YAPE_QR_PATH`.
   - Manejo numérico robusto en backend para montos de procedimientos TUPA (`sigd_doc.tupa_procedimiento.monto` y sanitización regex de textos `S/ ...`), previniendo errores de casteo en PostgreSQL.
   - Aceptación de UUIDs canónicos estándar en DTOs de derivación (`REGEX_UUID`) para compatibilidad con identificadores de semillas/fixtures del sistema.
   - Verificación E2E real en vivo aprobada: Bloqueo 409 por pago pendiente -> Pago asistido por Yape con registro de operación -> Emisión de Constancia de Pago / Recibo Interno de Tesorería -> Desbloqueo y derivación exitosa -> Consulta ciudadana y en ventanilla por DNI.
   - *Nota:* Este archivo `WORKING-CONTEXT.md` se mantiene para memoria contextual local y está expresamente excluido de commits y stage.
5. **Integración QR Automático — TAYPI Sandbox (Migración 22):**
   - Migración relacional `22_sigd_tesoreria_taypi_sandbox.sql` (`chk_tra_orden_pago_metodo` actualizado con `QR_AUTOMATICO_SANDBOX`, columnas de proveedor y webhook: `payment_provider`, `provider_payment_id`, `provider_checkout_token`, `provider_qr_image`, `provider_checkout_url`, `provider_status`, `provider_expires_at`, `confirmed_source`, `provider_reference`, índice `idx_tra_orden_pago_provider_payment_id`).
   - Captura no intrusiva de `req.rawBody` en `express.json({ verify })` en `backend/src/app.ts` para validación criptográfica HMAC-SHA256 con `crypto.timingSafeEqual` ante webhooks de TAYPI (`POST /api/v1/webhooks/taypi`).
   - Confirmación transaccional con bloqueo pesimista `SELECT ... FOR UPDATE`, verificación de moneda `PEN` y monto exacto, emisión de correlativo `REC-YYYY-NNNNNN`, traza de auditoría, evento outbox `PAGO_CONFIRMADO` y transición FSM automática a `REGISTRADO` (desbloqueo de expediente).
   - Frontend Tesorería (`TesoreriaPage.tsx`) con 3 pestañas operativas (`Efectivo`, `Yape Asistido`, `QR Automático Sandbox`), polling defensivo en tiempo real con ejecución inmediata de verificación, renderizado de QR dinámico, botón de contingencia/regeneración ante expiración y enlace al simulador móvil de sandbox (`https://sandbox.taypi.pe/simulator`).
   - Guía de demostración documentada bajo `docs/TAYPI_SANDBOX_DEMO.md` sin exposición de credenciales sensibles.

---

## 7. Presentación Institucional y Scoping de Bandejas por Rol (RutaDoc)
1. **Mapeo Institucional de Áreas (`frontend/src/utils/areaPresentacion.ts`):**
   - Mapeo centralizado de UUIDs canónicos a badges accesibles y nombres institucionales claros:
     - `a0000000-0000-0000-0000-000000000001` -> Subdirección Académica (`SDA`).
     - `a0000000-0000-0000-0000-000000000002` -> Dirección General (`DIR`).
     - `null` / `undefined` -> Mesa de Partes (`MESA`).
   - Regla UI: Queda terminantemente prohibido exponer UUIDs crudos al usuario en headers, tablas o formularios de búsqueda.
2. **Scoping de Bandeja en Backend (`ServicioRutaDoc.listar`):**
   - Cuando el actor es `ESPECIALISTA` o `SECRETARIO` y no cuenta con rol de supervisión global (`ADMINISTRADOR`, `DIRECTOR`), el backend restringe por omisión `filtrosEfectivos.areaId = actor.unidadOrganicaId`.
   - Evita que roles de área operativa visualicen expedientes pendientes en Mesa de Partes que no han sido derivados a su despacho, previniendo errores 403 Forbidden al inspeccionar el detalle.
3. **Consistencia de Relación de Área en Base de Datos (`rutadoc.repository.ts`):**
   - Uso de `COALESCE(ultimo.area_actual_id, e.area_destino_id::text)` al vincular con `sigd_org.area` (`area_actual_nombre`, `area_actual_codigo`), garantizando seguimiento ininterrumpido a lo largo de transiciones de estado documentales.
4. **Compatibilidad Estricta de Pruebas de Integración (Vitest):**
   - Los títulos por rol en la bandeja de expedientes deben mantener el prefijo canónico `Bandeja de expedientes — [Subtítulo]`.
   - El campo de filtrado por área conserva `aria-label="Área UUID"` mientras exhibe etiquetas y selectores amigables para el usuario.
   - La pestaña por defecto se preserva en `PENDIENTES` para compatibilidad de suite.

---

## 8. Fase 5B — Identidad, Cuentas y Vínculos Institucionales (Migración 31 y 32)
1. **Separación Ontológica Estricta:**
   - `PERSONA` (`sigd_auth.persona`): Identidad civil biológica o legal (DNI, nombres, apellidos, correo, teléfono).
   - `CUENTA` (`sigd_auth.cuenta_usuario`): Credenciales y autenticación para acceso digital al sistema.
   - `VÍNCULO INSTITUCIONAL` (`sigd_auth.vinculo_institucional`): Relación jurídica temporal y clasificada con el IESTP (Postulante, Estudiante activo, Egresado, Titulado, Docente, Personal administrativo, Aliado externo).
   - `ASIGNACIÓN / CARGO` (`sigd_org.asignacion_personal`): Puesto orgánico operativo en la estructura jerárquica del instituto.
2. **Transición del Ciclo Académico y Simultaneidad:**
   - Soporta la evolución histórica de un estudiante: `POSTULANTE` -> `ESTUDIANTE_ACTIVO` -> `EGRESADO` -> `TITULADO`.
   - Permite múltiples vínculos activos simultáneos legítimos (ej. `TITULADO` + `DOCENTE`).
3. **Modelado en Base de Datos (Migración 31 y 32):**
   - Tablas creadas: `sigd_auth.tipo_vinculo_institucional` (catálogo con clasificación canónica) y `sigd_auth.vinculo_institucional`.
   - Constraints: `chk_vinculo_inst_estado` (`ACTIVO`, `FINALIZADO`, `ANULADO`), `chk_vinculo_inst_vigencia` (`fecha_fin >= fecha_inicio`), `chk_vinculo_inst_anulacion` (garantiza que anulaciones registren motivo y autor).
   - Índices en llaves foráneas: B-Tree en `persona_id`, `tipo_vinculo_id`, `programa_estudios_id` y `anulado_por` (previniendo table lock por FK).
4. **Seguridad y Minimización de Datos:**
   - BOLA mitigation: endpoint `/personas/:personaId/vinculos` restringido a `ADMINISTRADOR` o al propio titular si coincide el `personaId`.
   - Ley 29733: Vínculos anulados son filtrados para ciudadanos, y campos sensibles internos (`anulado_por`) se anonimizan (`null`) en vistas de administrados.
   - WORM Audit: Cada mutación transaccional registra evento en `sigd_audit.bitacora_auditoria`.

---

## 9. Fase 5C — Organización, Jerarquía y Responsabilidades Temporales (Migración 33)
1. **Separación Estructural vs. Temporal:**
   - `ÁREA` (`sigd_org.area`): Nodo en la jerarquía organizativa institucional modelado con `ltree` (`codigo_arbol`).
   - `CARGO` (`sigd_org.cargo`): Posición orgánica tipificada (`DIRECTOR_GENERAL`, `JEFE_UNIDAD`, `SECRETARIO_ACADEMICO`, `ESPECIALISTA`, etc.).
   - `ASIGNACIÓN DE PERSONAL` (`sigd_org.asignacion_personal`): Relación titular estructural entre una persona y un cargo con dedicación y vigencia.
   - `RESPONSABILIDAD TEMPORAL` (`sigd_org.responsabilidad_temporal`): Encargaturas, suplencias y delegaciones con acto resolutivo y alcance dinámico JSONB.
2. **Tipos de Responsabilidad Temporal:**
   - `ENCARGATURA`: Asume la titularidad interina de un área/cargo acéfalo o vacante.
   - `SUPLENCIA`: Reemplaza temporalmente al titular por ausencia justificada (licencia, comisión, etc.).
   - `DELEGACION`: Ejerce atribuciones específicas conferidas por el titular sin desplazar su titularidad.
3. **Inmutabilidad y Auditoría:**
   - Auditoría transaccional estricta mediante `sigd_audit.bitacora_auditoria`.
   - Estados de responsabilidad: `ACTIVA`, `FINALIZADA`, `REVOCADA`, `ANULADA` (con registro obligatorio de acto administrativo sustentatorio).

---

## 10. Fase 5D — Autorización Contextual, Perfiles Operativos y Segregación (Migraciones 34 y 35)
1. **Ecuación de Autorización Contextual:**
   $$\text{AUTORIZACIÓN} = \text{CUENTA} + \text{PERSONA} + \text{VÍNCULO} + \text{ASIGNACIÓN} + \text{RESPONSABILIDAD TEMPORAL} + \text{PERFIL OPERATIVO} + \text{ALCANCE} + \text{RECURSO} + \text{ACCIÓN} + \text{VIGENCIA}$$
2. **Principios de Seguridad Fail-Closed:**
   - Desacople estricto: Cuenta inactiva (`activo = false`) deniega inmediatamente toda autorización (`CUENTA_DESHABILITADA`).
   - Autoridad no demostrada en tiempo de ejecución resulta en HTTP 403 `ForbiddenError`.
   - Puente de compatibilidad transicional: Los roles RBAC JWT solo operan como prefiltros y permisos de lectura básica, pero NO confieren facultades sustantivas ni financieras definitivas.
3. **Perfiles Operativos Canónicos (`sigd_org.perfil_operativo`):**
   - `ADMINISTRADOR_SIGD`: Control técnico, gestión de infraestructura y administración orgánica. Requiere perfil activo para `ORGANIZACION_GESTIONAR`.
   - `APROBADOR_DIRECCION`: Aprobación institucional, resolución final de expedientes y suscripción directiva.
   - `GESTOR_RECEPCION_DOCUMENTAL`: Recepción, verificación, observación y calificación en ventanilla y mesa de partes (`DEVOLUCION_REVISAR`).
   - `AUTORIZADOR_DEVOLUCION` (Migración 35): Perfil funcional independiente (`DISEÑO_SIGD`) con competencia formal para autorizar solicitudes de devolución (`DEVOLUCION_AUTORIZAR`).
   - `GESTOR_AREA_ACADEMICA`: Gestión de expedientes en su área de competencia orgánica.
   - `GESTOR_ADMINISTRATIVO`: Gestión de apoyo, archivo y derivación interna.
   - `GESTOR_TESORERIA`: Recaudación, órdenes de pago, comprobantes y ejecución financiera de desembolsos (`DEVOLUCION_EJECUTAR`).
4. **Segregación Estricta de Funciones en Devoluciones (Casos A-I):**
   - Anti-Self-Approval: Solicitante no puede autorizar su devolución (`DENY`).
   - Segregación Ejecutora: Quien autoriza no puede ejecutar el desembolso (`DENY`).
   - Autoridad no asumida: `MESA_PARTES` legacy sin `AUTORIZADOR_DEVOLUCION` -> `DENY`.
   - Poder técnico acotado: `ADMINISTRADOR` sin perfil sustantivo -> `DENY`.
   - Ejecución condicionada: `TESORERIA` legacy sin `GESTOR_TESORERIA` -> `DENY`.
   - Temporalidad y vigencia: Perfil vencido (`vigente_hasta <= now()`) -> `DENY`.
   - Integridad de cuenta: Cuenta deshabilitada (`activo = false`) -> `DENY`.
5. **Adopción en Organización:**
   - Mutaciones de unidades orgánicas, cargos, asignaciones y responsabilidades temporales protegidas con `ORGANIZACION_GESTIONAR` vía `AuthorizationService`.

---

## 11. Fase 5E — TUPA Operativo, Versionado y Trazabilidad Histórica (Migración 36)
1. **Inmutabilidad Absoluta del TUPA Histórico:**
   - Regla institucional: `SIGD no reescribe el TUPA histórico`.
   - Una versión en estado `VIGENTE` o `HISTORICO` queda terminantemente bloqueada contra edición directa de sus procedimientos (`ConflictError` en backend y salvaguardas transaccionales).
   - Cualquier modificación (tarifas, requisitos, plazos, denominaciones) exige crear una nueva versión o revisión en estado `BORRADOR` (vía clonación o creación incremental).
2. **Ciclo de Vida de Versiones y Revisiones Intra-anuales:**
   - Estados canónicos: `BORRADOR`, `PENDIENTE_VALIDACION`, `VIGENTE`, `HISTORICO`, `ANULADO`.
   - Soporte de múltiples revisiones en un mismo ejercicio fiscal: restricción de unicidad compuesta `uq_tupa_version_anio_revision (anio, revision)` (ej. `2027 R1`, `2027 R2`).
   - Activación atómica con Advisory Lock (`987654330`): la activación de una nueva versión archiva la versión vigente previa a `HISTORICO` con `vigente_hasta = fechaActivacion` y activa la nueva versión con `vigente_desde = fechaActivacion`.
3. **Clasificación Operativa Canónica (7 Categorías):**
   - `PROCEDIMIENTO_APROBADO`: Procedimientos formales institucionales.
   - `SERVICIO_ACADEMICO`: Constancias, certificados, duplicados, solicitudes académicas.
   - `SERVICIO_ADMINISTRATIVO`: Trámites administrativos internos o de gestión.
   - `SOLICITUD_NO_DOCUMENTARIA`: Solicitudes operativas o atenciones sin expediente formal.
   - `TRAMITE_INTERNO`: Trámites de uso exclusivo entre dependencias.
   - `TRAMITE_URGENTE`: Procedimientos de atención prioritaria.
   - `OTRO`: Procedimientos excepcionales o residuales.
4. **Desacople Semántico: `genera_expediente` !== `requiere_pago`:**
   - Existen trámites con expediente formal gratuitos (`genera_expediente = true`, `monto = 0`).
   - Existen servicios de pago directo en ventanilla sin apertura de expediente documentario (`genera_expediente = false`, `monto > 0`).
   - Existen trámites gratuitos sin expediente (`genera_expediente = false`, `monto = 0`) y trámites documentarios arancelados (`genera_expediente = true`, `monto > 0`).
5. **Vinculación Histórica e Inmutabilidad de Expedientes (Snapshots WORM):**
   - Cada expediente radicado queda vinculado de forma vitalicia a la versión TUPA y procedimiento vigentes en el instante exacto de su presentación (`sigd_doc.expediente_tupa_vinculo`).
   - Los triggers de base de datos `tr_tupa_vinculo_inmutable` y `tr_tupa_vinculo_no_truncar` impiden cualquier modificación (`UPDATE`), eliminación (`DELETE`) o truncado (`TRUNCATE`) del vínculo histórico.
   - Cambios de arancel o denominación en versiones posteriores (ej. TUPA 2027) no alteran el monto, requisitos ni versión del expediente radicado bajo TUPA 2026.
6. **Diferenciador Estructurado de Versiones (`Diff`):**
   - Servicio comparador campo por campo (`obtenerDiffVersiones`) entre dos versiones cualesquiera (`A` y `B`).
   - Clasificación determinista de cambios: `agregados`, `eliminados`, `modificados` (con desglose `campo`, `antes`, `despues`), y `sinCambios`.
7. **Autorización Contextual 5D:**
   - Permiso `TUPA_GESTIONAR`: Permite listar versiones completas, crear borradores, clonar versiones, modificar procedimientos en borrador e inspeccionar diffs. Asignado al perfil operativo `GESTOR_TUPA`.
   - Permiso `TUPA_ACTIVAR`: Exclusivo para autorizar la publicación y activación de versiones TUPA en producción. Reservado a `APROBADOR_TUPA` / `APROBADOR_DIRECCION`.
   - Fail-closed: El rol técnico `ADMINISTRADOR_SIGD` carece de autoridad para activar versiones en caliente sin contar con el perfil de aprobación sustantiva. Cuentas inactivas o tokens inválidos son rechazados con HTTP 403 / 401.

---

## 12. Fase C3 — Pre-Enrutamiento TUPA, Responsables Operativos y Homologación Técnica (Migraciones 46, 47, 48, 49)
1. **Doble Capa de Gobierno TUPA:**
   - Capa A (Versión Institucional): `sigd_doc.tupa_version` en estado `VIGENTE` o `HISTORICO`.
   - Capa B (Procedencia Técnica): `sigd_doc.tupa_registro_version` con `estado_validacion = 'APROBADO'` y referencia sustentatoria inmutable.
   - El trigger `sigd_doc.fn_tupa_vinculo_validar()` bloquea cualquier radicación si el procedimiento no posee `estado_validacion = 'APROBADO'`.
2. **Homologación Técnica 72/72 (Migración 49):**
   - Los 18 procedimientos del prototipo inicial conservan: `referencia_aprobacion = 'VALIDACION_PROTOTIPO_SIGD:TUPA-SUIZA-2026:V1'`.
   - Los 54 procedimientos complementarios fueron formalmente homologados bajo: `referencia_aprobacion = 'HOMOLOGACION_TECNICA_SIGD:TUPA-SUIZA-2026:C3.3'`.
   - Radicabilidad plena demostrada: 72 / 72 procedimientos superan `fn_tupa_vinculo_validar()`.
3. **Reglas Operativas de Pre-enrutamiento y Derivación:**
   - Mesa de Partes (DIR) recibe físicamente toda radicación externa.
   - El pre-enrutamiento (`GET /api/v1/expedientes/:id/destino-tupa`) resuelve automáticamente la unidad responsable técnica (`SDA` para académicos con `GESTOR_AREA_ACADEMICA`, `DIR` para administrativos con `GESTOR_ADMINISTRATIVO`).
   - Anti-Autoatención (`CONFLICTO_INTERES_EXPEDIENTE_PROPIO`): el solicitante no puede derivar su propio trámite (HTTP 403).
   - Desviación Motivada (`JUSTIFICACION_DESVIACION_REQUERIDA`): si el operador deriva a un área distinta de la unidad responsable TUPA, se exige obligatoriamente una justificación motivada (mínimo 10 caracteres) y se registra el evento outbox `DesviacionDestinoTupaRegistrada`.
   - Destino no enrutable: Si el área de destino no cuenta con personal operativo activo y vigente, la derivación se rechaza con HTTP 422 `AREA_NO_ENRUTABLE`.
   - Asignación formal: La asignación individual de un expediente debe realizarse a través del servicio formal `POST /api/v1/expedientes/:id/asignar` (asignación embebida prohibida).
4. **Integridad Criptográfica de Migraciones:**
   - Migración 48: `bdc1b3dc3f30a6eef20d9fafa5ca1a103c64b5e8cd0e5b5a01e86f3fff242bb3` (MATCH).
   - Migración 49: `c7950761359c51b3f191408aa6342dfb7ae23b8b0087e52805f4cf79dd2cc64b` (MATCH).
5. **Fase C3.5 — Coherencia de Radicación y `genera_expediente`:**
   - Principio ontológico: `RESOLVER DESTINO ≠ AUTORIZAR RADICACIÓN` y `HOMOLOGACIÓN ≠ RADICACIÓN`.
   - Homologación técnica 72/72 en `APROBADO` certifica procedencia y requisitos; no obliga a que todo trámite abra expediente documentario SIGD.
   - Centralización de dominio en `TupaVersionRepository.validarElegibilidadRadicacion`:
     * `genera_expediente === true` -> ALLOW (18 procedimientos documentarios abren expediente y CUT).
     * `genera_expediente === false` -> DENY con HTTP 409 `PROCEDIMIENTO_NO_GENERA_EXPEDIENTE` (49 procedimientos operativos/servicios directos). Cero mutaciones.
     * `genera_expediente === null` -> DENY con HTTP 409 `RADICACION_TUPA_NO_DETERMINADA` (5 procedimientos fail-closed). Cero mutaciones.
   - Todos los puntos de entrada backend (`radicacion-virtual`, `ventanilla-presencial`, `mesa-partes-digital`) invocan esta validación dentro de la transacción ANTES de `CutService.generar()` y antes de cualquier persistencia.
   - `TupaDestinoService.resolverDestinoProcedimiento` resuelve deterministamente el destino institucional (`SDA`, `DIR`) y enrutabilidad para los 72 procedimientos sin crear expedientes dummy.
   - Suite de integración C3 ampliada a 18 casos con 18/18 PASS y 0 FAIL.
6. **Certificación Final de Regresión y Armonización de Arnés C3:**
   - Frontend: Normalizado `justificacionDesviacion: valor.justificacionDesviacion ?? ''` en `DerivacionModal.tsx` resolviendo tipado estricto `string`.
   - Backend Unit Mocks: Fixtures sintéticos en `fase2-mesa-partes-vinculacion.spec.ts`, `radicacion-orden-pago.spec.ts`, `ventanilla-integridad-identidad.spec.ts` y `workflow-derivaciones-5g.spec.ts` alineados contractualmente al validador C3.5 (`validarElegibilidadRadicacion`) y pre-enrutamiento TUPA.
   - Concurrencia Vitest: Configurado `testTimeout: 15000` en `backend/vitest.unit.config.ts` mitigando saturación de CPU por Argon2id native en Windows.
   - Estado Certificado: 100% de suites en verde (Frontend: 878/878 PASS; Backend unit: 1247/1247 PASS; Backend C3 física: 18/18 PASS; Backend C0, C1, C2, 5K.1, 5K.2: 100% PASS; Typecheck y Build: 0 errores).

---

## 13. Fase C3.6 — Circuito Operativo Real por TUPA (Migración 50 y Motor Workflow)
1. **Principio Canónico Institucional:**
   - `ÁREA ≠ ROL ≠ PERFIL ≠ FUNCIÓN ≠ PASO DE WORKFLOW`.
   - Solo existen dos áreas institucionales operativas físicas: Dirección General (`DIR`) y Subdirección Académica (`SDA`). No se crean áreas artificiales por trámite.
2. **Migración 50 (`50_sigd_workflow_tupa_circuitos.sql`):**
   - Registrada y aplicada con hash SHA-256 verificado y script de rollback idempotente.
   - 3 Definiciones canónicas: `WF_TUPA_DOC_SDA_DIR` (Patrón 1: SDA -> DIR), `WF_TUPA_DOC_DIR_DIR` (Patrón 2: DIR -> DIR), `WF_TUPA_DOC_SDA_SDA` (Patrón 3: SDA -> SDA).
   - 3 Versiones V1.0 con 6 pasos estructurados: `REVISION_REQUISITOS`, `VALIDACION_PAGO`, `DERIVACION_AREA`, `ATENCION_TECNICA`, `APROBACION_FIRMA`, `ARCHIVO`.
   - 18 Mapeos de procedimientos documentarios (`genera_expediente = true`): 15 en Patrón 1, 1 en Patrón 2, 2 en Patrón 3.
3. **Piloto Completo Certificado (10 Pasos):**
   - Procedimiento: `p1-fila-06` ("Certificado de Suficiencia de Idioma Inglés").
   - Flujo Institucional: Mesa Pública (Virtual) -> Mesa de Partes interna (DIR) -> Calificación Documental -> Emisión Orden de Pago (S/ 100) -> Pago Confirmado en Tesorería -> Derivación Formal a SDA -> Asignación a Especialista -> Calificación y Envío a Firma -> Firma Electrónica Sandbox y Resolución por Director General -> Notificación vía Outbox (`PAGO_CONFIRMADO`, `ExpedienteAtendido`) -> Archivado Físico con ubicación (Estante, Balda, Caja).
4. **Bypass Legítimo de Tesorería:**
   - Procedimientos con `monto = 0` / `NO_REQUIERE_PAGO` omiten la intervención de Tesorería y habilitan la derivación directa tras la revisión documental.
5. **Circuito de Observación y Subsanación:**
   - La observación documentaria congela los plazos y transiciona el expediente a `OBSERVADO`. La subsanación ciudadana lo devuelve a `EN_REVISION` para reevaluación.
6. **Segregación de Funciones y Fail-Closed:**
   - Derivación bloqueada si el pago está pendiente (HTTP 409 `PAGO_PENDIENTE`).
   - Bloqueo determinista de autoatención (HTTP 403) para administrados y ciudadanos intentando derivar o resolver sus propios trámites.
7. **Estado de Regresión Integral:**
   - Suite C3.6: 5 / 5 PASS (0 FAIL).
   - Suite C3: 18 / 18 PASS (0 FAIL).
   - Suite C2: 20 / 20 PASS (0 FAIL).
   - Suite C1: 9 / 9 PASS (0 FAIL).
   - Suite C0: 19 / 19 PASS (0 FAIL).
   - Suites 5K.1 y 5K.2: 23 / 23 PASS (0 FAIL).
   - Backend Unit Tests: 1,247 / 1,247 PASS (0 FAIL across 88 suites).
   - Frontend Test Suite: 878 / 878 PASS (0 FAIL across 97 suites).
   - Typecheck y Builds (Backend y Frontend): 0 errores.

---

## 14. Fase C3.6.2: Cierre Funcional de Gate de Requisitos y FSM Subsanado (Certificado)
1. **Gate Documental Obligatorio (`C3_6_HALLAZGO_GATE_REQUISITOS`):**
   - El endpoint `POST /api/v1/expedientes/:id/derivar` evalúa determinísticamente mediante `evaluarElegibilidadDerivacion`:
     * Todos los requisitos documentales obligatorios y activos (`tipo_requisito = 'DOCUMENTAL' AND obligatorio = true AND activo = true`) de la versión snapshot exacta del expediente (`sigd_doc.expediente_tupa_vinculo.registro_version_id`).
     * Deben contar con evidencia en estado `VALIDADO` o `CONFORME` en `sigd_doc.expediente_evidencia_requisito`.
     * Si alguno está ausente, observado o pendiente de validación, la derivación se rechaza fail-closed con HTTP 409 `REQUISITOS_DOCUMENTALES_PENDIENTES` y delta transaccional cero.
     * Procedimientos con 0 requisitos documentales obligatorios (e.g. `p1-fila-06`) satisfacen el gate documental automáticamente.
     * La obligación financiera (`PAGO_PENDIENTE`, HTTP 409) opera como gate independiente: requiere que el pago esté formalmente `CONFIRMADO` en `sigd_tra.orden_pago`.
2. **FSM Subsanado Institucional (`C3_6_HALLAZGO_FSM_SUBSANACION`):**
   - La operación ciudadana `POST /api/v1/expedientes/:id/subsanar` culmina de forma determinista y transaccional en `sigd_tra.expediente.estado = 'SUBSANADO'` y proyección `sigd_rut.estado_actual_expediente.estado_nuevo = 'SUBSANADO'` (movimiento WORM único: `OBSERVADO -> CORRECCION -> SUBSANADO`).
   - Queda estrictamente prohibida la autoderivación o autoavance instantáneo a `EN_REVISION` en la misma transacción ciudadana.
   - Todo intento de derivar directamente desde `SUBSANADO` es bloqueado con HTTP 400/422 `ESTADO_INVALIDO`.
   - Se habilitó el servicio institucional formal `POST /api/v1/expedientes/:id/iniciar-revision` (y `/movimientos/iniciar-revision`), accesible exclusivamente por funcionarios con custodia y rol autorizado (`MESA_PARTES`, `ESPECIALISTA`, `SECRETARIO`, `DIRECTOR`, `ADMINISTRADOR`). Un intento de administrado/ciudadano es bloqueado con HTTP 403 `ADMINISTRADO_NO_AUTORIZADO`. Genera movimiento WORM independiente `SUBSANADO -> INICIAR_REVISION -> EN_REVISION`.
3. **Contrato de Elegibilidad Centralizado y Frontend:**
   - Implementado `evaluarElegibilidadDerivacion` expuesto en `GET /api/v1/expedientes/:id/elegibilidad-derivacion` y embebido en `/api/v1/expedientes/:id/resumen`.
   - Frontend (`ExpedienteDetallePage.tsx` y `DerivacionModal.tsx`): desactiva el botón "Derivar" con tooltip explicativo si existen requisitos pendientes o si el estado es `SUBSANADO`. Muestra banner explicativo y botón institucional "Iniciar Revisión Formal" según corresponda.
4. **Certificación y Cero Regresiones:**
   - Suite C3.6.2: 9 / 9 PASS (0 FAIL).
   - Suite C3.6: 5 / 5 PASS (0 FAIL).
   - Suite C3: 18 / 18 PASS (0 FAIL).
   - Suites Previas (C0, C1, C2, 5K.1, 5K.2): 71 / 71 PASS (0 FAIL).
   - Backend Unit Suites: 1,248 / 1,248 PASS (0 FAIL across 88 suites).
   - Frontend Unit Suites: 878 / 878 PASS (0 FAIL across 97 suites).
   - Typechecks y Builds (Backend y Frontend): 0 errores.
   - Seguridad: 0 vulnerabilidades (npm audit limpio).
   - Datos e Integridad: Matriz canónica 72 TUPA (18 true, 49 false, 5 null), 32 vínculos históricos, hashes migraciones 46–50 100% MATCH, 0 migraciones DDL espurias.

---

## 15. Fase UX/UI 4 — Saneamiento de Accesos Públicos, Enlaces Legales e Identidad Visual

1. **Catálogo TUPA Público sin Bloqueo 403:**
   - Se habilitó la lectura pública no autenticada de procedimientos y servicios a través de `GET /api/v1/tramites/tupa?publico=true` en `tramites.controller.ts`, garantizando la exclusión estricta de `categoria === 'ACTUACION_INTERNA'`.
   - En frontend (`CatalogoTupaPage.tsx`), se eliminó la restricción artificial de pantalla completa (`!autorizado`), permitiendo a cualquier visitante anónimo consultar las fichas de trámites, requisitos, aranceles y plazos.
   - Se mantuvo la protección de la copia oficial escaneada en PDF (`TUPA_2026_OFICIAL.pdf`), cuya descarga formal requiere solicitud aprobada (`/solicitud-acceso-tupa`) o credenciales institucionales.
   - La funcionalidad de radicación documentaria e invocación de `TupaDynamicFormModal` se preservó intacta.

2. **Saneamiento de Enlaces Legales y Eliminación de Textos de Desarrollo:**
   - Se reorientó el enlace de pie de página "Normativa y Bases Legales" y la opción de navegación "Ayuda" desde `/flujo-validez-legal` hacia la ruta canónica `/transparencia/normativa`.
   - Se implementó la pestaña `normativa` en `TransparenciaLegalPage.tsx` con el marco jurídico institucional de la República del Perú (TUO Ley 27444, Ley 27269, D. Leg. 1412, D.S. 070-2013-PCM CVD, Ley 29733, RVM 177-2021-MINEDU).
   - Se sanitizó completamente `FlujoValidezLegalPage.tsx`, sustituyendo nombres personales de alumnos y textos provisionales ("Pendiente del integrante responsable") por las áreas orgánicas responsables institucionales ("Secretaría Académica", "Dirección General", "Oficina de Tecnologías de la Información", "Módulo en homologación institucional").

3. **Verificación Física y Responsive:**
   - Validado en navegador real a 1366×768 (Desktop) y 390×844 (Mobile) sin desbordes horizontales (`scrollWidth === innerWidth`).
   - Cero regresiones en HomePage, HeaderInstitucional y suites de TramiCore.

---

## 16. Fase UX/UI 4.1 — Saneamiento Integral del Formulario del Catálogo TUPA

1. **Resolución de Flujos Duplicados y Enrutamiento Funcional:**
   - **Procedimientos con CUT (`genera_expediente = true`):** Se enrutan a la página dedicada `/mesa-partes?procedimiento=[codigo]`, preseleccionando automáticamente el procedimiento TUPA en el Paso 2 con sus requisitos estructurados, sin exigir comprobante previo obligatorio (pago posterior o en caja).
   - **Servicios y Bienes Institucionales (`genera_expediente = false`):** Se atienden mediante el modal rediseñado de 3 pasos montado sobre `ModalBase` (`size="lg"`), eliminando fondos translúcidos difusos y delimitando la altura a `max-h-[90vh]` con scroll vertical interno.
   - **Exclusión de Actuaciones Internas:** Filtrado estricto de las 5 entradas internas (`ACTUACION_INTERNA`) para que nunca aparezcan expuestas al ciudadano.

2. **Saneamiento Financiero del Comprobante de Pago:**
   - Se convirtió `numeroComprobante` de obligatorio a opcional en las plantillas `ACADEMICO` y `DOCUMENTARIO` (`tupaFormulariosConfig.ts`), respetando que las órdenes de pago institucionales se liquidan en Tesorería posterior a la radicación.

3. **Verificación y Cobertura:**
   - Tests unitarios de frontend (`CatalogoTupaPage.test.tsx`, `HomePage.test.tsx`, `HeaderInstitucional.test.tsx`): 22/22 PASS.
   - Typechecks y Builds (Frontend y Backend): 0 errores (`tsc --noEmit`, `vite build`, `tsc -p tsconfig.build.json`).
   - Validado en navegador real a 1366×768 y 390×844 con capturas de evidencia física.

---

## 17. Fase UX/UI 4.1 — Corrección Focalizada de Desacoplamiento Funcional TUPA

1. **Desacoplamiento Estricto por Tipología de Procedimiento:**
   - **Procedimientos con CUT (`genera_expediente = true` - 18 registros):** Conservan el botón principal `"Iniciar Trámite con CUT"` que enlaza a `/mesa-partes?procedimiento=[codigo]` con preselección reactiva en el Paso 2 y requisitos estructurados.
   - **Conceptos No Radicables para Ciudadanos (`genera_expediente = false` no internos - 44 registros):** Se eliminó el botón de auto-solicitud digital (`"Iniciar Trámite de Solicitud"`), sustituyéndolo por la **Ficha Informativa de Atención** oficial (que detalla el área responsable y la modalidad/plazo de atención sin inventar datos).
   - **Uso Institucional Preservado:** Los roles institucionales (`MESA_PARTES`, `ADMINISTRADOR`, `DIRECTOR`, etc.) conservan la acción `"Registrar en Ventanilla"` que invoca `TupaDynamicFormModal` con los permisos requeridos por el backend.
   - **Procedimientos Pendientes (`genera_expediente = NULL` - 5 registros):** Muestran el bloque informativo `"Radicación Digital No Habilitada · Procedimiento en proceso de homologación técnica para radicación en SIGD"`, sin acción de apertura de expediente ni generación de CUT, respetando el bloqueo *fail-closed* del backend (`RADICACION_TUPA_NO_DETERMINADA`).
   - **Actuaciones Internas (`ACTUACION_INTERNA` - 5 registros):** Estrictamente filtradas de la vista de ciudadanos y visitantes externos.

---

## 18. Fase UX/UI 4.2 — Lenguaje Claro y Ayuda Contextual Institucional

1. **Componente Reutilizable `ContextualHelp` (`ContextualHelp.tsx`):**
   - **Diseño No Invasivo:** Ícono sutil `HelpCircle` discreto colocado al lado de términos clave o conceptos complejos.
   - **Comportamiento Accesible:**
     - En escritorio: Apertura por hover con delay de 180ms (anti-parpadeo) o por clic/tap toggle.
     - En móvil/táctil: Apertura por tap y cierre seguro al tocar fuera (outside-click/touch) o pulsar el botón `✕`.
     - Teclado y accesibilidad: Foco alcanzable por tabulador, cierre inmediato con tecla `Escape` devolviendo el foco al trigger, atributos `aria-expanded`, `aria-controls`, `aria-label`, y rol `region`.
     - Contención de Viewport: Estilo sólido `bg-slate-900 border-slate-700/80 text-white` con `max-w-[calc(100vw-2rem)]`, garantizando 0 desbordes laterales en pantallas de 390px (medición real: ancho 288px, margen libre 82.5px).
   - **Separación Semántica de Etiquetas:**
     - Integración con el componente `Input` mediante la prop `labelSuffix` colocada fuera del elemento `<label>`, evitando la anidación inválida de botones dentro de etiquetas HTML5 y permitiendo la correcta resolución por `getByLabelText`.

2. **Saneamiento en Lenguaje Claro:**
   - **Mesa de Partes Digital (`MesaPartesDigitalPage.tsx`):**
     - Paso 1: "Tipo de solicitante \*" (opciones limpias: "Persona natural", "Empresa o entidad (Persona jurídica)"), "Correo para avisos y constancias \*", "Número de teléfono celular \*", "Dirección o domicilio".
     - Paso 2: "Trámite solicitado y motivo" ("Elige tu trámite"), buscador en el catálogo de trámites, ocultamiento de códigos internos de fila (`p1-fila-XX`), "Asunto de la solicitud" con ayuda contextual.
     - Paso 3: "Documentos y requisitos" (explicación de PDF y qué es la foliación oficial según Ley N° 27444).
     - Paso 4 y Cierre: Sustitución de "Administrado:" por "Solicitante:", total de páginas foliadas, y eliminación de jerga técnica de pruebas ("canal Taypi / DEMO_QR" sustituido por "canales de pago autorizados").
   - **Catálogo TUPA (`CatalogoTupaPage.tsx`):**
     - Badges amigables al ciudadano: "Trámite Oficial", "Venta de Productos", "Alquiler y Servicios", "Trámites y Constancias".
     - Filtro por modalidad de atención: "Modalidad de atención:" con ayuda contextual sobre CUT y expedientes digitales.
     - Accordion "Detalle técnico" con código de catálogo restringido exclusivamente a operadores institucionales (`esInstitucional`).
   - **Consulta Pública (`ConsultaPublicaPage.tsx`):**
     - Ayuda contextual para "Código Único de Trámite (CUT)" y "Documento del Solicitante", explicando la protección de datos personales (Ley N° 29733) y el formato del cargo digital.
   - **Validador CVD (`ValidadorPublicoCvdPage.tsx`):**
     - Ayuda contextual explicando qué es el Código de Verificación Digital (CVD) y su función en la autenticidad de firmas digitales.

3. **Verificación y Pruebas:**
   - Tests Unitarios: 37/37 PASS (`ContextualHelp.test.tsx`, `CatalogoTupaPage.test.tsx`, `MesaPartesDigitalVinculacion.test.tsx`, `ValidadorCvdPage.test.tsx`, `registro-ciudadano-errors.test.tsx`).
   - Typechecks y Builds: 0 errores (`tsc --noEmit && vite build` completado exitosamente).
   - Verificación Visual en Vivo: Desktop (1366×768) y Móvil (390×844) verificados y documentados con capturas.
   - Git: `COMMIT = NO`, `PUSH = NO`. Backend: `BACKEND_MODIFICADO = NO`.

---

## 19. Fase UX/UI 4.3 — Validaciones de Identidad, Formularios y Cabecera Autenticada

1. **Módulo Canónico de Validación de Documentos (`documentValidation.ts`):**
   - **DNI Nacional (8 dígitos):** Validación estricta de exactamente 8 dígitos numéricos, `inputMode="numeric"`, `maxLength={8}`, bloqueo automático de letras y caracteres especiales, preservación estricta de ceros iniciales (e.g. `01234567`), indicador reactivo en tiempo real (`X / 8 dígitos`) y cálculo exacto de dígitos faltantes.
   - **RUC Empresarial (11 dígitos):** Validación de exactamente 11 dígitos numéricos, `inputMode="numeric"`, `maxLength={11}`, preservación de ceros iniciales, contador en vivo (`X / 11 dígitos`) y validación de tipos jurídicos.
   - **Carné de Extranjería (CE) y Pasaporte:** Preservación de longitudes reglamentarias (CE: 9 a 12 caracteres alfanuméricos en mayúsculas; Pasaporte: 6 a 15 caracteres) sin pérdida de formatos.
   - **Despliegue Transversal:** Integrado y probado en `MesaPartesDigitalPage.tsx`, `TupaDynamicFormModal.tsx`, `PersonaNaturalForm.tsx`, `PersonaJuridicaForm.tsx` y `ConsultaPublicaPage.tsx`.

2. **Login Institucional Compacto (`LoginPage.tsx`):**
   - **Ajuste Single-Screen:** Optimización de paddings, márgenes verticales y espaciados (`py-4 sm:py-6`, card `p-5 sm:p-7`, `space-y-3.5`) para caber en una sola pantalla sin scroll vertical en escritorios estándar (1366×768, 1024×768) y ventanas reducidas (900×650).
   - **Saneamiento de Etiquetas:** Etiqueta clara `"Usuario o correo institucional"`, placeholder institucional (`usuario@iestp-suiza.edu.pe o nombre de usuario`), texto de ayuda sin referencias a DNI y botón estándar `"Iniciar sesión"`.

3. **Cabecera Autenticada y Selector de Contexto (`HeaderInstitucional.tsx`):**
   - **Protección de Identidad Institucional:** Eliminación del colapso tipográfico mediante `shrink-0` y `whitespace-nowrap` en `"IESTP SUIZA"`, `"Instituto de Educación Superior"` y `"Tecnológico Público"`. Subtítulo largo delegado a pantallas amplias (`min-[1380px]:block`).
   - **Menú Accesible "Más" para Pantallas Intermedias (700px - 1279px):** Los ítems secundarios (índice >= 3) se agrupan ordenadamente dentro de un menú desplegable accesible con foco por teclado y cierre con tecla `Escape` o clic exterior, evitando cualquier salto de línea o desborde al abrir paneles laterales.
   - **Selector Contextual con Autorización Estricta:**
     - Si el usuario cuenta con un único contexto (`contextosDisponibles.length <= 1`), como un ciudadano regular, el selector NO se muestra.
     - Si cuenta con múltiples contextos (`contextosDisponibles.length > 1`), como personal institucional con acceso mixto, el selector se despliega con clara distinción visual del contexto activo y alternancia reactiva hacia las bandejas correspondientes.

4. **Coherencia del Catálogo TUPA (`TramitePage.tsx`):**
   - Eliminación de mensajes desalentadores o confusos ("se requiere solicitud aprobada para consultar las 72 entradas"), manteniendo la coherencia con el acceso directo al Catálogo Oficial TUPA público.

5. **Verificación y Cobertura:**
   - Tests Unitarios: 96/96 PASS en suites críticas (`documentValidation.test.ts`, `HeaderInstitucional.test.tsx`, `AppRouterGuards.test.tsx`, `CatalogoTupaPage.test.tsx`, `MisExpedientesPage.test.tsx`, `TramiteTupaCta.test.tsx`, `VentanillaTupa72.test.tsx`, `Fase5JCasilleroNotificaciones.test.tsx`, `HomePage.test.tsx`).
   - Typechecks y Builds: 0 errores (`tsc --noEmit && vite build` completado exitosamente en 3.88s; `npm run build` en backend exitoso).
   - Verificación Visual en Navegador Real: Desktop (1366×768, 1024×768, 900×650) y Móvil (390×844) documentados con 8 capturas físicas.
   - Directivas del Proyecto: `COMMIT = NO`, `PUSH = NO`, `BACKEND_MODIFICADO = NO`.

---

## 20. Fase UX/UI 4.4 — Consistencia Visual, Reducción de Espacio Vertical y Simplificación de Cabecera

1. **Reducción Integral de Espacio Vertical (Ajuste Desktop 1366×768):**
   - **Eliminación de `min-h-screen` Artificial:** Se retiró `min-h-screen` de los elementos `<main>` en `MesaPartesDigitalPage.tsx`, `CatalogoTupaPage.tsx` y `LoginPage.tsx`, permitiendo que el contenedor `flex-1` del `MainLayout` gestione armónicamente la altura sin empujar el footer hacia abajo ni forzar scrolls artificiales.
   - **Compactación de Contenedores y Secciones:**
     - `MesaPartesDigitalPage.tsx`: Padding vertical del contenedor reducido de `py-8` a `py-4 sm:py-6`; cabecera oficial reducida de `p-6 sm:p-8 space-y-5` a `p-4 sm:p-6 space-y-3.5`; tarjetas de pasos reducidas a `p-4 sm:p-6 space-y-4`.
     - `CatalogoTupaPage.tsx`: Padding vertical reducido a `py-4 sm:py-6`; cabecera a `p-4 sm:p-6 space-y-3`; espaciado de tarjetas y filtros optimizado para mostrar la primera fila completa de procedimientos en el primer pliegue de pantalla (first fold).
     - `TramitePage.tsx` & `TramiteWizard.tsx`: Ajuste a `max-w-5xl mx-auto py-4 sm:py-6 px-4 space-y-4`; cabecera oficial y cards de pasos reducidas a `p-4 sm:p-6`.
     - `LoginPage.tsx`: Reemplazo de `min-h-screen` por `flex flex-1 items-center justify-center py-6 sm:py-8`, garantizando contención completa en una sola pantalla sin scroll vertical en 1366×768, 1024×768 y 900×650.

2. **Cabecera Institucional Limpia (Eliminación del Selector Personal / Institucional):**
   - **Eliminación del Switch Ruidoso:** Se retiraron completamente los botones/tabs de conmutación "Personal / Institucional" del `HeaderInstitucional.tsx` (tanto en la barra desktop como en el menú desplegable móvil), eliminando cualquier sobrecarga visual, deformación o desborde en pantallas intermedias y estándar (1024×768).
   - **Presentación Sobria del Usuario:** Muestra el avatar con iniciales (`getIniciales`), nombre y credenciales oficiales (rol y área institucional) o acceso directo a "Mi cuenta" para ciudadanos, acompañado del botón estándar "Salir".
   - **Estabilidad Certificada:** 0 saltos de línea, 0 textos fragmentados y alineación horizontal perfecta.

3. **Estandarización Canónica de Carné de Extranjería (CE a 8 Dígitos Numéricos):**
   - **Regla Numérica Estricta:** CE normalizado a exactamente 8 dígitos numéricos (`inputMode="numeric"`, `maxLength={8}`, regex `/^[0-9]{8}$/`, preservación estricta de ceros iniciales como `00123456`, descarte automático de letras y símbolos).
   - **Textos de Ayuda Canónicos:**
     - DNI: *"Ingrese los 8 dígitos del DNI"* (placeholder: `45872315`).
     - RUC: *"Ingrese los 11 dígitos del RUC"* (placeholder: `20123456789`).
     - Carné de Extranjería: *"Ingrese los 8 dígitos del Carné de Extranjería"* (placeholder: `00123456`).
   - **Despliegue Transversal:** `documentValidation.ts`, `registroCiudadano.schema.ts` (`naturalSchema` y `juridicalDocumentSchema`), `PersonaNaturalForm.tsx` y `MesaPartesDigitalPage.tsx`.

4. **Saneamiento Inclusivo del Login:**
   - Etiqueta del identificador cambiada a `"Usuario o correo electrónico"`, placeholder `"usuario@iestp-suiza.edu.pe o tu correo"` y helper `"Ingresa tu usuario o correo registrado"`, eliminando sesgos restrictivos para la ciudadanía.

5. **Verificación y Cobertura:**
   - **Tests Unitarios:** 129/129 PASS (`documentValidation.test.ts`, `registroCiudadano.test.ts`, `HeaderInstitucional.test.tsx`, `LoginPage.redirect.test.tsx`, `CatalogoTupaPage.test.tsx`, `MesaPartesDigitalVinculacion.test.tsx`, `TramiteTupaCta.test.tsx`, `AppRouterGuards.test.tsx`).
   - **Build de Producción:** `tsc --noEmit && vite build` completado exitosamente en 4.16s con 0 errores de tipado o empaquetado.
   - **Inspección Física en Navegador Real:** Verificación completa en viewports 1366×768, 1440×900, 1024×768 y 390×844 con 9 capturas de pantalla físicas archivadas.
   - **Directivas del Proyecto:** `COMMIT = NO`, `PUSH = NO`, `BACKEND_MODIFICADO = NO`.

---

## 21. Corrección Focalizada: Anexos y Requisitos del Paso Documentos (Mesa de Partes Digital)

1. **Diagnóstico Canónico de Requisitos TUPA (`p1-fila-06` - Certificado de Inglés):**
   - **Requisitos Oficiales en Base de Datos (`sigd_doc.tupa_requisito_documental`):**
     - `REQ-01`: *"Pago en el Área de Tesorería"* (`tipo_requisito: 'FINANCIERO'`, `obligatorio: true`, `es_anexo_digital: false`, `id_anexo: null`).
     - `REQ-02`: *"Emisión de la B/V"* (`tipo_requisito: 'INTERNO'`, `obligatorio: true`, `es_anexo_digital: false`, `id_anexo: null`).
   - **Anexos Oficiales (`sigd_doc.tupa_anexo`):** 0 anexos asociados a `p1-fila-06`. Los únicos registros globales en el sistema (`FUT_OFICIAL_2026` y `DJ_REPRESENTACION_2026`) tienen `es_descargable: false` y `activo: false` (propuesta de diseño pendiente de homologación en MinIO).
   - **Causa Raíz del Selector Genérico:** `MesaPartesDigitalPage.tsx` consultaba una ruta inexistente `/api/v1/tramites/tupa/versiones/${proc.registroVersionId}/requisitos` (HTTP 404). Al fallar, `requisitosEstructurados` quedaba vacío y la vista caía en el fallback genérico de PDF único. Se corrigió invocando `obtenerRequisitosProcedimiento(proc.registroVersionId || proc.codigo)` que consulta `/api/v1/tramites/tupa/procedimientos/:id/requisitos`.

2. **Arquitectura y Clasificación Semántica en Paso 3 («Documentos»):**
   - **Documento Principal Obligatorio (Art. 113 TUO Ley N° 27444 — D.S. N.° 006-2026-JUS):**
     - Toda petición ante la administración exige los requisitos del escrito formal (Art. 113 TUO vigente, anteriormente Art. 124 del derogado D.S. 004-2019-JUS).
     - Constituye el **Documento Principal Obligatorio** (Folio 1 en adelante) con control de carga dedicado y badge `Obligatorio *`.
   - **Requisitos Documentales Específicos:**
     - Individualización de cada requisito documental con badges `Obligatorio *` u `Opcional`.
     - Vinculación estricta de cada archivo cargado a su correspondiente `idRequisito`.
     - Bloqueo preventivo de descargas falsas: solo se ofrece enlace/botón de descarga si `anexo.esDescargable === true && anexo.activo === true`.
     - Cuando el trámite no posee requisitos documentales adicionales (como `p1-fila-06`), se despliega una tarjeta explicativa oficial informando que solo se requiere la Solicitud Principal.
   - **Separación Estricta de Requisitos Financieros e Internos:**
     - Sección informativa dedicada a la **Orden de Pago Oficial** con la tarifa exacta del TUPA (S/. 100.00 para `p1-fila-06`).
     - Aclaración expresa de que la orden de pago se liquida tras radicar en Tesorería y que el pago previo no es barrera de radicación digital.
     - Sección de **Actuaciones Internas** detallando la emisión de boleta/voucher ("B/V" = Boleta de Venta) como labor interna de oficio.
   - **Foliación Secuencial y Prevención de BOLA/Contaminación:**
     - Foliación automática correlativa inmutable (`F. 1 a X`, `F. X+1 a Y`).
     - Limpieza de adjuntos al cambiar de procedimiento en el Paso 2 para evitar arrastre de requisitos ajenos (`REQUISITO_AJENO_PROCEDIMIENTO`).
     - Paso 4 (Confirmación): Vista previa estructurada de documentos adjuntos con sus folios asignados.

3. **Verificación, Cobertura y Gobernanza Normativa:**
   - **Cita Legal Rector:** Alineada al Art. 113 de la Ley N.º 27444 (D.S. N.º 006-2026-JUS). El Art. 124 rige deberes de recepción de Mesa de Partes.
   - **Mecanismo de Formalización:** Declaración Jurada Simple en Línea sujeta a presunción de veracidad y fiscalización posterior (Art. 34 LPAG). No equivale a firma digital de la Ley 27269 (requiere Directiva Institucional de la Mesa de Partes Digital para su formalización reglamentaria).
   - **Tests Unitarios:** `MesaPartesDocumentosRequisitos.test.tsx` (5/5 PASS), `MesaPartesDigitalVinculacion.test.tsx` (5/5 PASS). Suite completa frontend: 947 PASS | 1 SKIPPED.
   - **Typechecks y Builds:** `tsc --noEmit` frontend y backend sin errores; `vite build` completado exitosamente en 5.26s.
   - **Directivas del Proyecto:** `COMMIT = NO`, `PUSH = NO`.

---

## 22. Fase de Estabilización Final — Bloque 1 (Prioridad A: Radicación con CUT, Documento Principal y Requisitos)

1. **Procedimiento Focalizado:**
   - **Procedimiento:** Certificado de Inglés (`p1-fila-06`, `id_procedimiento: 3852e80f-1253-4c92-9eca-f2bf860261c1`).
   - **Versión Snapshot Aprobada:** `registro_version_id: 11720d13-da80-433c-8a24-d02cfd2cb5de`.
   - **Costos y Flujo Oficial:** Tasa arancelaria S/ 100.00 (`intervencion_financiera: 'REQUIERE_PAGO'`).
   - **Unidad Receptora:** Dirección General (`DIR`, UUID `a0000000-0000-0000-0000-000000000002`).
   - **Unidad Responsable:** Subdirección Académica (`SDA`, UUID `a0000000-0000-0000-0000-000000000001`).

2. **Diagnóstico y Corrección de Errores Reales en Radicación y Tránsito:**
   - **Defecto 1 (Disociación Orgánica en Radicación Digital):**
     - *Causa:* `mesaPartesDigital.service.ts` insertaba `area_destino_id = NULL` en `sigd_tra.expediente` y el string literal `'MESA_PARTES'` en `sigd_rut.estado_actual_expediente.area_actual_id`.
     - *Impacto:* `sigd_rut.estado_actual_expediente` no cruzaba con `sigd_org.area` (cuyo `area_id` es UUID), invisibilizando el expediente en las bandejas de entrada de Dirección General (`DIR`) y rompiendo el control de custodia para derivar.
     - *Corrección:* `validarElegibilidadRadicacion` ahora extrae `unidad_receptora_id` del procedimiento (`p.unidad_receptora_id`). `mesaPartesDigital.service.ts` asigna canónicamente `areaDestinoId = elegibilidad.unidadReceptoraId || 'a0000000-0000-0000-0000-000000000002'`, registrando tanto `sigd_tra.expediente.area_destino_id` como `sigd_rut.estado_actual_expediente.area_actual_id` con el UUID canónico de DIR.
   - **Defecto 2 (Bloqueo FSM Permanente en PENDIENTE_PAGO):**
     - *Causa:* Al radicarse un procedimiento con costo > 0 (`p1-fila-06`), el estado proyectado inicial es `PENDIENTE_PAGO`. Cuando Tesorería confirmaba el pago o pasarela conciliaba, actualizaba `sigd_tra.expediente SET estado = 'REGISTRADO'`, pero **no actualizaba** `sigd_rut.estado_actual_expediente`.
     - *Impacto:* `derivaciones.service.ts` consultaba `COALESCE(u.estado_nuevo, e.estado)` que seguía siendo `'PENDIENTE_PAGO'`, arrojando error `ESTADO_INVALIDO: El expediente en estado PENDIENTE_PAGO no puede ser derivado`.
     - *Corrección:* En `tesoreria.service.ts`, `confirmarPago`, `conciliarPagoPasarela` y `generarOrdenPago` sincronizan atómicamente `sigd_rut.estado_actual_expediente` con el nuevo estado (`REGISTRADO` o `PENDIENTE_PAGO`) y emiten el correspondiente movimiento en `sigd_rut.movimiento_tramite`.

3. **Garantías de Regresión e Integridad:**
   - `EXP-2026-000018` intacto sin modificaciones.
   - Base de datos preservada sin mock data arbitraria.
   - Cobertura de pruebas verificada:
     - TramiCore: 229 tests PASS.
     - RutaDoc: 237 tests PASS.
     - Tesorería: 87 tests PASS.
     - Frontend (Mesa de Partes): 10 tests PASS.
     - Typecheck backend y frontend: 0 errores.
     - `COMMIT = NO`, `PUSH = NO`.

---

## 23. Fase de Estabilización Final — Bloque 2 (DIR → Derivación SDA → Recepción → Asignación al Especialista → Inicio Atención)

1. **Circuito Focalizado:**
   - **Flujo:** `DIR → Derivación a SDA → Recepción → Asignación al especialista → Inicio de atención`.
   - **Expediente de Prueba:** Certificado de Inglés (`p1-fila-06`), radicado canónicamente en `DIR` (`a0000000-0000-0000-0000-000000000002`) con arancel S/ 100.
   - **Actores Institucionales Reales:**
     - `director_demo` (`48b38966-150f-4fe6-8be6-ca9405c379b6`, rol `DIRECTOR`, área `DIR`).
     - `secretario_demo` (`f62b07fa-6257-4d06-be7d-940b7305ae67`, rol `SECRETARIO`, área `SDA`).
     - `responsable_ingles_demo` (`b5ef5f9f-6963-4bcc-b2bc-621c1aa22702`, rol `ESPECIALISTA`, área `SDA`).
     - `especialista_demo` (`008feadd-98f6-4787-b655-a766623ac154`, rol `ESPECIALISTA`, área `SDA`).

2. **Invariantes Críticos de Base de Datos y Corrección de Errores Reales:**
   - **Invariante FSM Documental vs Estado Operativo:**
     - `sigd_rut.estado_actual_expediente.estado_nuevo` tiene FK estricta a `sigd_rut.estado_tramite(codigo)` (`REGISTRADO`, `RECEPCIONADO`, `EN_CALIFICACION`, `DERIVADO`, `EN_REVISION`, `OBSERVADO`, `SUBSANADO`, `EN_FIRMA`, `RESUELTO`, `ARCHIVADO`).
     - `PENDIENTE_PAGO` es un estado administrativo de `sigd_tra.expediente(estado)`, NO un estado de ruta documental. Cualquier intento de insertar o actualizar `sigd_rut.estado_actual_expediente.estado_nuevo = 'PENDIENTE_PAGO'` viola la restricción `estado_actual_expediente_estado_nuevo_fkey`.
     - El bloqueo financiero opera fail-closed en `sigd_tra.expediente(estado = 'PENDIENTE_PAGO')` y `sigd_tra.orden_pago(estado = 'CONFIRMADO')`.
   - **Inicialización de Secuencia en Radicación (`sigd_rut.movimiento_secuencia`):**
     - El trigger `sigd_rut.actualizar_estado_actual_expediente()` exige `secuencia < EXCLUDED.secuencia`. Al crearse la proyección inicial con secuencia 1 sin inicializar `movimiento_secuencia`, el primer movimiento generaba secuencia 1 y el trigger fallaba silenciosamente en actualizar `estado_actual_expediente`.
     - Se corrigió en `mesaPartesDigital.service.ts` inicializando atómicamente `sigd_rut.movimiento_secuencia (expediente_id, ultima_secuencia) VALUES ($1::uuid, 1) ON CONFLICT DO UPDATE`.
   - **Protección Fail-Closed en Derivación:**
     - En `derivaciones.service.ts`, `derivarExpediente` evalúa `CASE WHEN e.estado = 'PENDIENTE_PAGO' THEN 'PENDIENTE_PAGO' ELSE COALESCE(u.estado_nuevo, e.estado, 'REGISTRADO') END`. Si el expediente se encuentra en `PENDIENTE_PAGO`, la derivación es rechazada inmediatamente con `DomainError('ESTADO_INVALIDO' / 'PAGO_PENDIENTE')`.
   - **Recepción en SDA e Idempotencia:**
     - `recepcionarExpediente` transiciona el expediente a `EN_REVISION`, actualiza `sigd_tra.expediente.estado = 'EN_REVISION'`, y rechaza a operadores fuera del área destinataria con HTTP 403 (BOLA). Una segunda invocación es idempotente (no-op).
   - **Asignación y Restricción de Atención Técnica:**
     - `ExpedienteAsignacionService.asignarExpediente` valida pertenencia orgánica a `SDA`, persiste en `sigd_rut.expediente_asignacion` y actualiza la proyección `sigd_rut.estado_actual_expediente(usuario_asignado_id, persona_asignada_id)`.
     - Solo el especialista asignado (`responsable_ingles_demo`) puede registrar atención técnica (`atenderExpediente`). Un especialista no asignado es bloqueado de acuerdo a la matriz RBAC institucional.

3. **Garantías de Regresión y Verificación:**
   - **Expedientes Históricos:** `EXP-2026-000018` y `EXP-2026-000148` verificados intactos en estado `RESUELTO`.
   - **Pruebas de Integración Reales:** `backend/tests/integration/rutadoc/circuito-bloque2-completo.spec.ts` (12/12 PASS).
   - **Pruebas Unitarias Backend:** 1279 PASS | 0 FAIL | 9 SKIPPED (90 test files passed).
   - **Pruebas Frontend:** 950 PASS | 0 FAIL | 1 SKIPPED (102 test files passed).
   - **Compilación Backend (`tsc -p tsconfig.build.json`):** 0 errores (código 0).
   - **Typecheck Frontend (`tsc --noEmit`):** 0 errores (código 0).
   - **Directivas del Proyecto:** `COMMIT = NO`, `PUSH = NO`.

---

## 24. Cierre Funcional Prioritario — Radicación Pública (Mesa de Partes Digital)

1. **Incidencia Reportada en `/mesa-partes`:**
   - Al seleccionar Certificado de Inglés (`p1-fila-06`), adjuntar PDF, aceptar declaración jurada y presionar «Presentar trámite», la interfaz mostraba:
     `«Ocurrió un error al procesar la radicación digital. Verifique los datos ingresados»`.

2. **Diagnóstico Técnico y Causa Raíz:**
   - **Defecto Principal (HTTP 413 Payload Too Large):**
     - En `backend/src/app.ts`, `express.json()` operaba con el límite por defecto de body-parser (100 KB = 102,400 bytes).
     - El archivo PDF adjuntado en base64 totalizaba ~1.7 MB (1,717,520 bytes), siendo rechazado a nivel de middleware con `PayloadTooLargeError: request entity too large`.
   - **Enmascaramiento de Error:**
     - En `backend/src/errors/error-mapper.ts`, `PayloadTooLargeError` no estaba mapeado y caía en el fallback de error 500 (`INTERNAL_ERROR`), retornando `{ detail: "Ocurrió un error interno en el servidor." }`.
   - **Defecto Latente en Base de Datos (`chk_asiento_canal`):**
     - En `backend/src/domains/tramicore/mesaPartesDigital.service.ts`, el insert en `sigd_tra.asiento_registro` enviaba `canal_ingreso = 'MESA_PARTES_DIGITAL'`.
     - La restricción de tabla PostgreSQL `chk_asiento_canal` exige estrictamente: `CHECK (canal_ingreso = ANY (ARRAY['MESA_VIRTUAL', 'MESA_PRESENCIAL']))`. Superado el límite de tamaño, la radicación hubiera fallado con error de integridad de constraint.
   - **Visualización de Errores en Frontend:**
     - En `frontend/src/pages/tramite/MesaPartesDigitalPage.tsx`, el bloque `catch` solo leía `message` o `detail`, ignorando el arreglo `invalidParams` de las validaciones de esquema.

3. **Correcciones Aplicadas:**
   - `backend/src/app.ts`: Se configuró `limit: '50mb'` en `express.json()` y `express.urlencoded({ extended: true, limit: '50mb' })`.
   - `backend/src/errors/error-mapper.ts` y `backend/src/middleware/error-middleware.ts`: Se mapearon explícitamente `PayloadTooLargeError` y status 413 retornando código `PAYLOAD_TOO_LARGE` y HTTP 413.
   - `backend/src/domains/tramicore/mesaPartesDigital.service.ts`:
     - Se corrigió `canal_ingreso` canónico a `'MESA_VIRTUAL'` (alineado con la restricción `chk_asiento_canal`).
     - Se agregó soporte para `clienteParam?: PoolClient` en `radicarDigital` para permitir transacciones de prueba con rollback total.
   - `frontend/src/pages/tramite/MesaPartesDigitalPage.tsx`: Se mejoró el manejo de excepciones para desempaquetar `invalidParams` y mostrar causas específicas de validación.
   - `backend/tests/integration/tramicore/mesa-partes-digital-e2e.spec.ts`: Nueva suite de integración que verifica:
     1. Aceptación de payloads base64 >100 KB sin error 413.
     2. Radicación integral para `p1-fila-06`, generación de CUT `EXP-2026-XXXXXX`, foliación continua (1-2), almacenamiento en MinIO, generación de Cargo Digital PDF, asignación inicial a `DIR`, generación de orden de pago `PAG-2026-XXXXXX` por S/ 100 en `PENDIENTE`, y rollback transaccional total (0 registros residuales).

4. **Verificación Integral y Estado de Invariantes:**
   - **Expedientes Históricos:** `EXP-2026-000018` y `EXP-2026-000148` verificados inalterados en estado `RESUELTO` con último evento `FIRMA` (secuencia 6).
   - **Pruebas de Integración Radicación Digital:** 2/2 PASS (`mesa-partes-digital-e2e.spec.ts`).
   - **Pruebas de Integración Bloque 2:** 12/12 PASS (`circuito-bloque2-completo.spec.ts`).
   - **Pruebas Unitarias Backend:** 1279 PASS | 0 FAIL (90 suites).
   - **Pruebas Frontend:** 950 PASS | 0 FAIL (102 suites).
   - **Typecheck Backend y Frontend:** 0 errores.
   - **Compilación Backend (`tsc`):** Código 0.
   - **Directivas del Proyecto:** `COMMIT = NO`, `PUSH = NO`.

---

## 25. Cierre Definitivo de Mesa de Partes Digital

1. **UX/UI Catálogo Colapsado y Retención de Trámite:**
   - En `MesaPartesDigitalPage.tsx`, al seleccionar un procedimiento TUPA, el buscador y el catálogo general se ocultan de inmediato.
   - Se muestra únicamente una tarjeta destacada con el trámite elegido, su tarifa oficial (`S/ 100.00` o `Gratuito`), plazo legal y el botón de acción «Cambiar trámite».
   - Al pulsar «Cambiar trámite», se despliega el buscador y catálogo con la opción «Cancelar cambio y mantener trámite seleccionado».
   - La selección persiste íntegra al avanzar hacia los pasos 3 y 4 o retroceder hacia los pasos 1 y 2.

2. **Saneamiento de Textos y Eliminación de Caracteres Corruptos:**
   - **Migración DDL 51:** `51_sigd_limpieza_textos_tupa_requisitos.sql` (y rollback `51_sigd_limpieza_textos_tupa_requisitos_rollback.sql`) aplicada bajo advisory lock sin bloqueos de tabla exclusivos (`ACCESS EXCLUSIVE`).
   - Se sanearon los 171 registros con interrogaciones `?` en `sigd_doc.tupa_requisito_documental` heredados de codificaciones históricas.
   - Textos de requisitos internos simplificados a: `"Actuación o verificación interna institucional. No requiere trámite del administrado."`.
   - Textos financieros simplificados a: `"Tasa oficial liquidada mediante orden de pago en Tesorería."`.
   - Función auxiliar `limpiarTexto()` en frontend que previene y neutraliza cualquier residuo de interrogación o espaciado irregular.

3. **Gobernanza de Límites y Protección contra DoS:**
   - **Coherencia Matemática:** Límite técnico institucional por archivo de 25 MB binario (Directiva de Mesa de Partes Digital / MinIO Storage; los requisitos formales del escrito corresponden al Art. 113 LPAG — D.S. 006-2026-JUS). Expansión Base64 de 4/3 eleva un archivo de 25 MB a ~33.33 MB. Con metadatos JSON y headers, el payload asciende a ~35 MB.
   - **Segmentación en Express (`backend/src/app.ts`):** Límite extendido de 50 MB (`limit: '50mb'`) delimitado exclusivamente a rutas con ingesta documental (`/api/v1/tramites`, `/api/v1/storage`, `/api/v1/firma`).
   - Para el resto de rutas de la API, se aplica un límite estricto de 2 MB (`limit: '2mb'`), cerrando la exposición a ataques de denegación de servicio por agotamiento de memoria.
   - En el frontend, se incorporó un tope acumulado de 35 MB combinados (`MAX_TOTAL_SIZE_BYTES = 35 * 1024 * 1024`), alertando preventivamente antes de iniciar la transmisión.

4. **Verificación Automatizada y Códigos de Salida:**
   - **Servidor HTTP 201 y CUT:** `backend/tests/integration/tramicore/mesa-partes-digital-e2e.spec.ts` (3/3 PASS, exit code 0) validando respuesta HTTP 201 y CUT canónico `EXP-2026-XXXXXX` con PDF real, sin generar expedientes operativos residuales en BD.
   - **Backend Unit Tests:** 90 suites PASS | 1 skipped (1279 tests PASS, exit code 0).
   - **Frontend Unit Tests:** 102 suites PASS | 1 skipped (950 tests PASS, exit code 0).
   - **Backend Integración (RutaDoc + TramiCore):** 15/15 tests PASS (exit code 0).
   - **Typecheck Backend (`tsc --noEmit`):** 0 errores (exit code 0).
   - **Typecheck Frontend (`tsc --noEmit`):** 0 errores (exit code 0).
   - **Build Backend (`tsc -p tsconfig.build.json`):** Exit code 0.
   - **Build Frontend (`vite build`):** Exit code 0 (5.47s).
   - **Expedientes Históricos:** `EXP-2026-000018` y `EXP-2026-000148` 100% inalterados en estado `RESUELTO` (secuencia 6).
   - **Directivas:** `COMMIT = NO`, `PUSH = NO`.

---

## 26. Estabilización Final: Bloque 3 (Especialista SDA → Dictamen Técnico → Elevación a Dirección → Resolución Institucional → Firma)

1. **Circuito Estabilizado:**
   - **Especialista SDA (`USER_RESPONSABLE_INGLES`):**
     - Recibe expediente en `EN_REVISION` custodiado en `SDA`.
     - Consulta solicitud del ciudadano (`Solicitud_Ciudadano_Ingles.pdf`), requisitos y trazabilidad.
     - Emite evaluación técnica favorable: registra `ATENCION_TECNICA` en `sigd_rut.workflow_instancia` y adjunta dictamen técnico en `sigd_doc.documento_adjunto` con `id_requisito = null` y clave interna `dictamenes/`.
     - RBAC: Especialista sin facultades de despacho no puede elevar directamente a firma.
   - **Elevación a Dirección (`USER_SECRETARIO_SDA`):**
     - Secretaría de SDA ejecuta `enviarAFirmaExpediente`.
     - Remitente real: `SDA` (`AREA_SDA_ID`).
     - Destinatario real: `DIR` (`AREA_DIR_ID`).
     - Transición canónica FSM: `EN_REVISION` -> `ENVIAR_A_FIRMA` -> `EN_FIRMA`.
     - Actualización síncrona de custodia en `sigd_tra.expediente` (`area_destino_id = DIR`) y `sigd_rut.estado_actual_expediente` (`area_actual_id = DIR`).
     - Bandeja: el expediente desaparece de `EN_TRAMITE` de SDA y aparece en `POR_FIRMAR` de DIR.
   - **Generación del Acto Resolutivo Oficial:**
     - Control Fail-Closed estricto: Todo intento de firmar el PDF presentado por el ciudadano es rechazado con HTTP 422 (`DOCUMENTO_NO_ES_ACTO_RESOLUTIVO`).
     - Se genera la Resolución Directoral oficial en formato A4 institucional con estructura legal:
       - VISTO: Incorpora el petitorio y el dictamen técnico emitido por el especialista.
       - CONSIDERANDO: Fundamentación técnica y jurídica (TUPA y LPAG).
       - SE RESUELVE: Declara PROCEDENTE la solicitud ciudadana.
       - Código de Verificación Digital (CVD): Estampado y persistido en `sigd_doc.resolucion` y `sigd_doc.documento_adjunto`.
   - **Firma Digital DNIe y Transición Final:**
     - Director General (`USER_DIRECTOR_DIR`) prepara sesión DNIe (`prepararFirmaDnie`).
     - Firma criptográfica con certificado X.509 y clave privada del Director.
     - Verificación criptográfica (`verificarYRegistrarFirmaDnie`) y registro WORM en `sigd_doc.firma_digital_documento`.
     - `resolverExpedienteConFirma`: Valida evidencia de firma previa (fail-closed ante intentos sin firma con `EVIDENCIA_FIRMA_REQUERIDA`).
     - Transición FSM canónica: `EN_FIRMA` -> `FIRMA` -> `RESUELTO`.
     - Movimiento WORM registrado y custodia confirmada en `DIR` (pestaña `ATENDIDOS`).
     - Expediente no avanza a notificación ni archivo antes de tiempo.

2. **Garantía de Inalterabilidad y Aislamiento de Base de Datos:**
   - `EXP-2026-000018` y `EXP-2026-000148` verificados inalterados en estado `RESUELTO` con último evento `FIRMA` (secuencia 6).
   - Todas las pruebas de integración utilizan transacciones aisladas con `ROLLBACK` total, asegurando 0 registros operativos residuales.
   - Sin alteraciones de esquema DDL ni semillas no autorizadas.

3. **Verificación Automatizada Completa:**
   - **Suite de Integración Bloque 3:** `backend/tests/integration/rutadoc/circuito-bloque3-completo.spec.ts` (15/15 PASS, exit code 0).
   - **Suite de Integración Bloque 2:** `backend/tests/integration/rutadoc/circuito-bloque2-completo.spec.ts` (12/12 PASS, exit code 0).
   - **Suite de Integración TramiCore:** `backend/tests/integration/tramicore/mesa-partes-digital-e2e.spec.ts` (4/4 PASS, exit code 0).
   - **Backend Unit Tests:** 90 suites PASS | 1 skipped (1279 tests PASS, exit code 0).
   - **Frontend Unit Tests:** 102 suites PASS | 1 skipped (950 tests PASS, exit code 0).
   - **Builds:** Backend (`tsc -p tsconfig.build.json` exit 0), Frontend (`vite build` exit 0).
   - **Directivas:** `COMMIT = NO`, `PUSH = NO`.

---

## 27. Saneamiento de Radicación Real: Corrección de Columna Inexistente en `sigd_auth.persona`

1. **Defecto Real en Servidor (`42703`):**
   - **Error en Logs:** `[ERROR 5xx] correlation_id=b9d9911d-8667-4a69-968e-2b03485a948d method=POST path=/api/v1/tramites/mesa-partes-digital error: column "actualizado_en" of relation "persona" does not exist`.
   - **Causa Raíz:** En `backend/src/domains/tramicore/mesaPartesDigital.service.ts` (línea 125), al detectarse un administrado previamente registrado en `sigd_auth.persona` (como `ciudadano_demo` con DNI `99000001` u otros en el padrón), el servicio ejecutaba un `UPDATE` incluyendo `actualizado_en = now()`. La tabla `sigd_auth.persona` carece de esa columna (solo posee `id_persona`, `tipo`, `id_documento`, `creado_en`, `direccion`, `ubigeo_distrito`). En consecuencia, la transacción PostgreSQL abortaba y retornaba HTTP 500 al navegador.
   - **Inocuidad en Base de Datos:** La transacción transaccional ejecutó `ROLLBACK` total inmediato. Cero registros residuales (sin CUT, sin expediente, sin orden de pago ni documentos en MinIO).

2. **Corrección Aplicada:**
   - En `backend/src/domains/tramicore/mesaPartesDigital.service.ts`, se eliminó la asignación a la columna inexistente `actualizado_en`, conservando la actualización de `direccion` y `ubigeo_distrito`.
   - El proceso `tsx watch` del backend recargó automáticamente los cambios en tiempo de ejecución.

3. **Verificación Focalizada:**
   - Se añadió la prueba de integración aislada en `backend/tests/integration/tramicore/mesa-partes-digital-e2e.spec.ts` con el procedimiento `Certificado de Estudios Superiores (06 Semestres)` (`6fcb1ea2-e73e-4dd4-a8bb-b6c8774671e6`), verificando:
     - Generación de CUT válido (`EXP-2026-XXXXXX`).
     - Tasa oficial TUPA generada por S/ 124.00 en `sigd_tra.orden_pago` con código `PAG-2026-XXXXXX`.
     - Actualización exitosa de dirección y ubigeo en `sigd_auth.persona` sin error de columna.
     - Asiento de registro formal en canal `MESA_VIRTUAL`.
     - Rollback total al finalizar la prueba (cero contaminación en base de datos operativa).
   - Suite `mesa-partes-digital-e2e.spec.ts`: 4/4 PASS (exit code 0).
   - Suites de integración RutaDoc Bloque 2 (12/12) y Bloque 3 (15/15): 27/27 PASS (exit code 0).
   - Compilación backend (`tsc -p tsconfig.build.json`): Exit code 0.



---

## 28. Corrección Focalizada de Contextos e Identidad Institucional

1. **Gobernanza Ontológica de Contextos (`auth.router.ts`):**
   - **Contextos Legítimos:**
     - Usuarios con capacidad institucional (`tieneCapacidadInstitucional === true`): Se entregan contextos `INSTITUCIONAL` (gestión de cargo y despacho) y `PERSONAL` (trámites individuales del administrado), ordenados con `INSTITUCIONAL` como opción activa por defecto al iniciar sesión.
     - Usuarios exclusivamente ciudadanos (`tieneCapacidadInstitucional === false`): Únicamente disponen del contexto `PERSONAL`, con `contextosDisponibles.length === 1`.
   - **Conmutación Controlada (`POST /api/v1/auth/contexto`):**
     - Al conmutar a `INSTITUCIONAL`, revalida en base de datos la vigencia estricta de roles (`sigd_org.usuario_rol`) o perfiles operativos (`sigd_org.asignacion_perfil_operativo`), emitiendo token JWT con rol institucional específico (`roles: [rolInst]`). Cuentas no autorizadas son rechazadas con HTTP 403 `INSTITUTIONAL_CONTEXT_NOT_AVAILABLE`.
     - Al conmutar a `PERSONAL`, emite token scoped con rol `CIUDADANO`.
     - Trazabilidad: Se mantiene inmutable `id_usuario` y `id_persona` en auditoría WORM en ambos contextos.

2. **Saneamiento de Cachés Frontend (`authStore.ts`):**
   - Invocación incondicional de `queryClient.clear()` en `cambiarContexto`: previene fugas de datos en memoria y garantiza que expedientes institucionales no se filtren a la bandeja personal, ni viceversa.

3. **Presentación de Identidad e Interfaz Sobria (`HeaderInstitucional.tsx`):**
   - **Identidad Individual Verificable:** El nombre real completo del usuario (`usuario.nombreCompleto`) se exhibe invariablemente en el botón principal, eliminando cualquier reemplazo por `"Mi cuenta"`.
   - **Etiquetas Canónicas Estrictas:**
     - «Mis trámites personales» (subtexto: `"Gestión de mis solicitudes y casilla electrónica"`).
     - «Funciones de mi cargo» (subtexto: `[Rol] · [Unidad Orgánica]`).
   - **Scoping Visual Estricto:** Rol y unidad orgánica se visualizan ÚNICAMENTE cuando el contexto activo es `INSTITUCIONAL`. En contexto `PERSONAL`, el subtítulo muestra limpiamente «Mis trámites personales» sin exposición de cargos ni dependencias.
   - **Ocultamiento de Selector:** Si el usuario dispone de un solo contexto (`contextosDisponibles.length <= 1`), el menú de conmutación queda completamente oculto.

4. **Conflicto de Interés y Administración de Cuentas:**
   - **Regla `CONFLICTO_INTERES_EXPEDIENTE_PROPIO`:** Verificada y activa en `authorization.service.ts` para todas las fases de trámite (`EXPEDIENTE_RECIBIR`, `EXPEDIENTE_OBSERVAR`, `EXPEDIENTE_CALIFICAR`, `EXPEDIENTE_DERIVAR`, `EXPEDIENTE_ATENDER`, `EXPEDIENTE_RESOLVER`, `FIRMA_FIRMAR`, `DEVOLUCION_AUTORIZAR`), impidiendo a cualquier funcionario operar sobre expedientes donde coincida `solicitanteUsuarioId` o `solicitantePersonaId`.
   - **Cuentas Genéricas vs Individuales:** Se constata que `sigd_auth.cuenta_usuario` carece de discriminador canónico explícito (`tipo_cuenta`). No se implementaron heurísticas frágiles ni DDL no autorizados.
   - **Gestión de Usuarios:** `POST /api/v1/admin/usuarios` documentado en estado 503 `CONTRATO_INTERMODULAR_PENDIENTE` debido a la discrepancia de tipos de identificador (BIGINT en IdentiCore vs UUID en OrganiCore), preservando estabilidad sin crear subsistemas espurios.

5. **Verificación y Pruebas:**
   - Tests Unitarios Backend: 90 suites PASS | 1 skipped (1281 tests PASS, exit code 0).
   - Tests Unitarios Frontend: 102 suites PASS | 1 skipped (951 tests PASS, exit code 0).
   - Tests de Integración (RutaDoc + TramiCore): 31/31 tests PASS (exit code 0).
   - Typechecks y Builds (Backend y Frontend): 0 errores (exit code 0).
   - Directivas: `COMMIT = NO`, `PUSH = NO`.


---

## 29. Cierre Pre-Exposición en `B_GERIC`: Flujo Certificado de Inglés (`p1-fila-06`) e Incidencias Conocidas

1. **Endurecimiento del Circuito con Evaluación Técnica Obligatoria (`p1-fila-06` — Certificado de Inglés):**
   - Bloqueo en RutaDoc contra derivaciones ordinarias prematuras (`SDA -> DIR` sin asignación formal ni dictamen técnico válido) y exigencia de evidencia técnica para `enviar-a-firma` y `resolver` cuando `unidad_responsable_id !== unidad_resolutiva_id`.
   - Conservación de derivaciones correctivas/excepcionales únicamente para roles autorizados (`SECRETARIO`, `DIRECTOR`, `ADMINISTRADOR`, `SUPERADMINISTRADOR`) con justificación (`>= 10` caracteres) y evento outbox `DerivacionCorrectivaExcepcionalRegistrada`, sin marcar `ATENCION_TECNICA` como completada.
   - Coherencia de acciones y `siguienteAccion` real por etapa en `ExpedienteDetallePage.tsx`.
   - `EXP-2026-000149` conservado intacto en PostgreSQL (`EN_REVISION` en `DIR`) para demostración.

2. **Incidencia Conocida Documentada (Sin Modificación):**
   - **`EXP-2026-000150` (Resolución de laboratorio sin objeto PDF en MinIO):** Se deja documentado que la resolución registrada para `EXP-2026-000150` presenta hash SHA-256 de contenido vacío (`e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`) al no existir el archivo PDF físico en MinIO. No se modifica ni regenera el expediente/documento para no ocultar la incidencia.

---

## 43. Bitácora de Cierre — Fase 5C.1: Memorandos Institucionales (Borradores y Vista Previa A4) (20 de Noviembre de 2026)

### 1. Contexto y Objetivos
- Implementación del primer flujo funcional y utilizable de emisión de memorandos institucionales en DocuCore.
- Caso Piloto Institucional: Subdirección Académica (SDA) -> Centro de Idiomas (CI).
- Alcance específico Fase 5C.1:
  1. Creación de borradores institucionales.
  2. Edición y actualización de borradores.
  3. Consulta y listado según alcance de la unidad orgánica.
  4. Generación de vista previa PDF A4 con marca de agua "BORRADOR — SIN VALIDEZ OFICIAL" y lema oficial 2026.
  5. Interfaz de usuario integrada en el portal web (Bandeja, Editor de Memorandos, Visor de Vista Previa PDF).
  6. Suite automatizada de pruebas de integración y autorización en base aislada.
- Fronteras estrictas de alcance respetadas:
  - Cero emisión oficial, cero firma digital, cero consumo de correlativos.
  - Columnas de numeración estrictamente en `NULL` (`numero_documento`, `numero_correlativo`, `emitido_por`, `emitido_en`).
  - Cero alteración o escrituras de prueba en `sigd_prueba`.

### 2. Componentes Incorporados
1. **Modelos y DTOs (`backend/src/domains/docucore/memorandos.types.ts`):**
   - Esquemas Zod para creación y edición de borradores (`crearMemorandoBorradorSchema`, `actualizarMemorandoBorradorSchema`).
   - Validación robusta de UUIDs compatibles con identificadores institucionales (ej. `a0000000-0000-0000-0000-000000000001`).
   - Constante oficial de tipo documental `UUID_MEM_TIPO_DOCUMENTO = 'a373f0c7-8d3e-4328-aec1-78409b539158'`.
2. **Almacenamiento Desacoplado de Cuerpo Textual (`backend/src/domains/docucore/memorandoStorage.service.ts`):**
   - Persistencia estructurada de cuerpo y metadatos de redacción con soporte dual MinIO/S3 y fallback local (`storage/documentos-internos/borradores/{id}.json`).
   - Cálculo automático del hash `sha256_preliminar` asociado a la fila en `sigd_doc.documento_interno`.
3. **Renderizado de Vista Previa A4 Institucional (`backend/src/domains/docucore/memorandoPdf.service.ts`):**
   - Generación de PDF A4 con `pdf-lib`.
   - Lema nacional oficial 2026: *"Año de la Esperanza y el Fortalecimiento de la Democracia"* (D.S. N.º 011-2026-PCM).
   - Escudo/logo institucional cargado dinámicamente desde `escudo-nacional-oficial.png` o fallback vectorial.
   - Encabezado formal institucional (A, DE, ASUNTO, REFERENCIA, EXPEDIENTE, FECHA).
   - Marca de agua diagonal semitransparente a 30° con texto "BORRADOR — SIN VALIDEZ OFICIAL".
   - Banners de advertencia superior e inferior destacando la ausencia de efectos jurídicos y numeración.
   - Espacio reservado para firma digital sin estampa final.
4. **Servicio y Enrutador DocuCore (`backend/src/domains/docucore/memorandos.service.ts`, `memorandos.router.ts`):**
   - Endpoints RESTful montados en `/api/v1/documentos/memorandos`:
     - `POST /borradores`: Creación de borrador.
     - `PUT /borradores/:id`: Edición de borrador (validación de pertenencia al área emisora).
     - `GET /borradores/:id`: Detalle completo con cuerpo textual.
     - `GET /`: Listado paginado filtrado por estado y alcance institucional.
     - `GET /borradores/:id/vista-previa-pdf`: Generación binaria y descarga del PDF A4.
   - Control de acceso institucional estricto mediante `autenticarActorDocuCore`:
     - Verificación en vivo de revocación de tokens (`token_version`).
     - Rechazo fail-closed de contextos personales o administrados.
     - Restricción estricta de edición y consulta de borradores al personal del área emisora y creador.
   - Trazabilidad y auditoría inmutable en `sigd_audit.bitacora_auditoria` con operaciones `INSERT` y `UPDATE`.
5. **Frontend Institucional:**
   - Servicio API con TanStack Query v5 (`frontend/src/services/memorandos.service.ts`).
   - Visor modal de PDF embebido (`frontend/src/components/documentos/ModalVistaPreviaPdf.tsx`).
   - Bandeja de memorandos (`frontend/src/pages/documentos/BandejaMemorandosPage.tsx`).
   - Formulario de redacción y edición (`frontend/src/pages/documentos/EditarMemorandoPage.tsx`).
   - Rutas protegidas (`/documentos/memorandos`, `/documentos/memorandos/nuevo`, `/documentos/memorandos/:id`) y navegación actualizada para roles institucionales (`DIRECTOR`, `SECRETARIO`, `ESPECIALISTA`, `MESA_PARTES`).

### 3. Validación y Pruebas
- **Compilación TypeScript Backend:** `tsc -p tsconfig.build.json` y `tsc --noEmit` exitosos (Exit Code 0).
- **Build de Producción Frontend:** `tsc --noEmit && vite build` exitoso (Exit Code 0, 2455 módulos transformados).
- **Suite de Pruebas Aisladas (`backend/tests/integration/domains/docucore/memorandos-fase5c1.isolated.test.ts`):**
  - Ejecutada sobre base efímera `sigd_test_5c1_isolated` (restaurada desde dump verificado post-5B.5).
  - 24/24 pruebas pasando exitosamente (Exit Code 0):
    * T1: Rechazo de creación sin token (401).
    * T2: Rechazo en contexto PERSONAL / Administrado (403).
    * T3: Rechazo de área inexistente o no vigente (400).
    * T4 (1-5): Creación de borrador SDA -> CI (201), estado BORRADOR, columnas de numeración en NULL, sha256 preliminar de 64 caracteres.
    * T5 (1-3): Verificación en base de datos de numeración NULL, correlativo institucional SDA/MEM/2026 intacto en 0, auditoría INSERT registrada con correlation_id válido.
    * T6 (1-3): Edición de borrador propio (200), actualización de asunto y cuerpo, preservación de estado BORRADOR.
    * T7: Rechazo de edición por área ajena (403).
    * T8: Listado y visibilidad según alcance institucional (200).
    * T9 (1-2): Detalle de borrador propio y bloqueo de borrador en elaboración para usuarios de otras áreas (403).
    * T10 (1-4): Vista previa PDF A4 con Content-Type `application/pdf`, cabecera `%PDF-`, peso > 10 KB.
    * T11: Rechazo de vista previa PDF para usuario de área ajena (403).
  - Base efímera eliminada al concluir la suite.
  - Verificación en `sigd_prueba`: Cero alteraciones (0 filas en `documento_interno` y `secuencia_documental_unidad`).

---

## 44. Bitácora de Cierre — Fase 5C.2: Preparación de Emisión y Numeración Automática de Memorandos (20 de Noviembre de 2026)

### 1. Contexto y Objetivos
- Continuación controlada de DocuCore sobre la base de la Fase 5C.1 (piloto `SDA` → `CI`).
- Implementación del flujo transaccional seguro para preparar un memorando institucional para firma (`BORRADOR` → `PENDIENTE_FIRMA`), asignar su correlativo oficial atómicamente, congelar su contenido JSON + binario PDF A4 definitivo sin firma y garantizar idempotencia HTTP real.
- Cero firma física con DNIe ni emisión oficial automática mientras `aprobado_oficial` permanezca en `false` en `sigd_prueba`.

### 2. Verificación y Correcciones Aplicadas sobre Fase 5C.1
1. **Pureza de `BORRADOR` ante Migración 58 (`memorandos.service.ts`):**
   - `crearBorrador` ahora inserta explícitamente `sigla_emisor = NULL`, `anio_fiscal = NULL`, `numero_documento = NULL`, `numero_correlativo = NULL`, `emitido_por = NULL`, `emitido_en = NULL` y `cvd = NULL`.
   - El campo `sigla_emisor` solo se congela al transicionar a `PENDIENTE_FIRMA`.
2. **Almacenamiento Durable, Consistencia y Cero Pérdida Silenciosa (`memorandoStorage.service.ts`):**
   - Soporte explícito `S3_Y_LOCAL` / `SOLO_LOCAL` con escritura atómica en disco (`.tmp` + `renameSync`) y propagación estricta de fallos (nunca sobrevive silenciosamente solo en RAM).
   - Compensación transaccional (`eliminarBorradorCompensatorio`, `eliminarPreparadoCompensatorio` y restauración de snapshot previo en edición) si PostgreSQL revierte tras escribir artefactos.
   - Verificación estricta de `sha256` contra PostgreSQL al leer borradores (`INTEGRIDAD_CONTENIDO_COMPROMETIDA`) y PDFs congelados (`INTEGRIDAD_PDF_COMPROMETIDA`).
   - Protección de metadatos S3 (`x-amz-meta-*`) en ASCII estricto tras detectar `SignatureDoesNotMatch` en MinIO por el carácter Unicode `º` en `numero_documento`.
3. **Renderizado PDF e Inspección Visual (`memorandoPdf.service.ts`):**
   - Inspección visual mediante renderizado PNG (`PyMuPDF`) de documento de 1 página (`BORRADOR`) y documento multipágina de 3 páginas (`PREPARADO_PARA_FIRMA`).
   - Corrección del envoltorio en negrita del campo `ASUNTO` (calculaba ancho con `Helvetica` en vez de `HelveticaBold`, provocando desborde horizontal en títulos largos).
   - Corrección de salto de línea seguro dentro de párrafos largos y centrado trigonométrico de la marca de agua diagonal.
4. **Sanitización de Logs:** Enmascaramiento de contraseñas en URLs PostgreSQL (`enmascararUrlBd`) en los arneses de prueba.

### 3. Autorización Institucional Contextual (`backend/src/domains/docucore/memorandos.auth.ts`)
- Evaluación fail-closed dependiente de **(usuario, área emisora, tipo documental `MEM`, acción)**:
  - `REDACTAR`: rol operativo institucional + asignación/rol/habilitación/perfil vigente en área emisora.
  - `REVISAR`: restringido a unidad emisora durante `BORRADOR` y `PENDIENTE_FIRMA`; habilita destinataria solo tras emisión/firma.
  - `PREPARAR_FIRMA`: exige competencia territorial sobre `area_emisora_id` **Y** evidencia explícita de facultad de firma para `MEM` (`asignacion_perfil_operativo` con permiso `FIRMA_FIRMAR`, `facultad_despacho`, `encargatura_despacho`, `responsabilidad_temporal` con `facultaFirma`/`facultaPrepararFirma`, o `rol_permiso` `FIRMA_FIRMAR` en el área). Un rol `DIRECTOR`/`SECRETARIO`/`ESPECIALISTA` sin evidencia específica sobre la unidad emisora y tipo `MEM` es rechazado con `403 FORBIDDEN`.
  - `EMITIR`: bloqueado deterministamente hasta Fase 5C.3.

### 4. Flujo Documental, Numeración e Idempotencia (`prepararParaFirma`)
- Endpoint `POST /api/v1/documentos/memorandos/borradores/:id/preparar-firma` (con `Idempotency-Key` + `confirmar_numeracion: true` + `sha256_esperado` opcional anti-TOCTOU).
- Invoca exclusivamente `sigd_doc.fn_asignar_siguiente_correlativo_documental(tipo_documental_id, anio_fiscal, area_id)`.
- Formato oficial: `MEMORANDO N.º 000001-2026-IESTP-SUIZA/<SIGLA>`.
- Bloquea con `422 SIGLA_PENDIENTE_APROBACION_OFICIAL` si `aprobado_oficial = false`.
- Rechaza reutilización de `Idempotency-Key` con payload distinto o sobre otro documento con `409 CLAVE_IDEMPOTENCIA_REUTILIZADA`.
- Congela PDF A4 sin marca de borrador, sin firmas ficticias, sin CVD público ni declaraciones falsas de conformidad PDF/A, y registra transición en `sigd_audit.bitacora_auditoria`.

### 5. Hallazgo Estructural Documentado para Fase 5C.3 (Sin Alterar Esquema en 5C.2)
- Se verificó en `sigd_prueba` que `sigd_doc.documento_adjunto` impone `chk_documento_adjunto_expediente_unico CHECK (num_nonnulls(expediente_id, expediente_tra_id) = 1)` y `sigd_doc.firma_digital_documento.documento_id` referencia a `documento_adjunto`.
- En 5C.2 no se requiere migración (el PDF preparado se congela vía S3/local y `documento_interno.sha256_preliminar`, dejando `documento_adjunto_id = NULL`).
- Para 5C.3 (registro de firma digital física DNIe en memorandos independientes sin `expediente_id`), se requerirá una migración aditiva específica (ej. `sigd_doc.firma_documento_interno` o soporte directo vinculado a `documento_interno_id`) aprobada antes de su ejecución.

### 6. Preparación Arquitectónica para Fase 5C.3 (Bit4id miniLector EVO + ReFirma / Firmador Local)
- El agente firmador/middleware local (ReFirma / componente nativo PC/SC para **Bit4id miniLector EVO**) opera estrictamente en la estación del funcionario; el **PIN del DNIe** nunca sale de la tarjeta/lector local ni se transmite/almacena en el backend ni en PostgreSQL.
- El backend nunca accede a claves privadas ni llaves del chip: entregará únicamente el hash/bytes congelados del PDF `PENDIENTE_FIRMA` (`GET /:id/pdf-preparado`), validará `sha256_preliminar` y, tras el estampado PAdES externo, verificará criptográficamente el certificado RENIEC, incrustación intacta sin post-modificación, registrará `sha256_firmado`, `firmado_en`, `cvd` único, y habilitará la emisión oficial (`EMITIDO`) solo cuando la sigla esté oficialmente aprobada.

### 7. Pruebas y Verificación Final
- `memorandos-fase5c1.isolated.test.ts` (base aislada `sigd_test_5c1_isolated`): **24/24 PASS** (Exit Code 0).
- `memorandos-fase5c2.isolated.test.ts` (base aislada `sigd_test_5c2_isolated`, incluyendo pruebas reales contra MinIO S3 y concurrencia `Promise.all` de 5 hilos): **25/25 PASS** (Exit Code 0).
- Compilación backend (`tsc --noEmit` + `tsc -p tsconfig.build.json`) y frontend (`tsc --noEmit && vite build`): **Exit Code 0**.
- Estado final de `sigd_prueba`: intacta (**0** documentos internos, **0** secuencias consumidas, siglas `CI`/`DIR`/`SDA` en `aprobado_oficial = false`, migraciones en **57** registros hasta ID **58**).

---

## 45. Bitácora de Cierre — Fase 5C.3: Firma Digital de Memorandos con DNI electrónico y Verificación PAdES (20 de Noviembre de 2026)

### 1. Contexto, Diagnóstico Previo y Regla de Reuso
- Continuación de DocuCore tras Fases 5C.1 y 5C.2 sobre el piloto `SDA` → `CI`.
- Se verificó en `sigd_prueba` y el código fuente:
  - `sigd_doc.documento_adjunto` exige `chk_documento_adjunto_expediente_unico` (`num_nonnulls(expediente_id, expediente_tra_id) = 1`) y `sigd_doc.firma_digital_documento` referencia a `documento_adjunto`, impidiendo almacenar firmas de memorandos autónomos sin `expediente_id`.
  - `dnieFirma.service.ts` implementa firma PKCS#7 separada (*detached*) orientada a `resolucion` / `expediente`, sin parser PAdES PDF ni validación de `/ByteRange` + `/Contents`.
  - `refirmaGateway.service.ts` constituye una especificación `PROPUESTA / PENDIENTE` sin servidor local conectado, y el hook heredado `frontend/src/hooks/useRefirmaGateway.ts` ejecutaba transiciones temporizadas sintéticas (`setTimeout`), por lo que quedó estrictamente descartado para simular firmas.

### 2. Migración 59 Aditiva WORM (Preparada — NO aplicada a `sigd_prueba`)
- `backend/migraciones/59_sigd_firma_documento_interno.sql`: crea `sigd_doc.firma_documento_interno` con integridad referencial (`documento_interno_id`, `firmante_usuario_id`, `firmante_persona_id`), índices en todas las FKs, índice parcial único `idx_firma_doc_interno_idempotencia`, `CHECK` criptográficos y trigger WORM `tr_proteger_firma_documento_interno_worm` (`BEFORE UPDATE OR DELETE`) que bloquea mutaciones tras registrar la firma. Permisos mínimos (`SELECT, INSERT`) para `sigd_app`.
- `backend/migraciones/rollbacks/59_sigd_firma_documento_interno_rollback.sql`: aplica *fail-closed* si ya existen registros de evidencia en `firma_documento_interno` y revierte limpiamente cuando está vacía.
- **Estado:** No aplicada en `sigd_prueba` ni añadida al `MANIFIESTO_BASELINE` automático de `migrate.ts`. Verificada end-to-end (aplicación, WORM y rollback) exclusivamente en bases temporales aisladas.

### 3. Infraestructura Criptográfica PAdES y Flujo de Firma (`backend/src/domains/docucore/`)
1. **Verificador Criptográfico PAdES Real (`padesVerifier.service.ts`):**
   - Valida prefijo exacto contra el PDF firmable autorizado (`PDF_SUSTITUIDO_O_ALTERADO`) para impedir sustitución documental.
   - Parsea `/ByteRange` (cobertura total `[0, b, c, d]` con `c + d == length`) y `/Contents` CMS/PKCS#7 DER con relleno estricto en ceros (`0x00`), extrae `SignedData`, rechaza MD5/SHA-1 (`ALGORITMO_FIRMA_DEBIL_PROHIBIDO`), verifica `messageDigest` contra el digest real de `/ByteRange` y valida firma RSA/ECDSA sobre los `signedAttrs` DER.
   - Extrae identidad DNI X.509 (`CertificateIdentityExtractor`), vigencias, y cadena de confianza (`DnieTrustStore`), clasificando honestamente certificados de laboratorio (`LABORATORIO_NO_OFICIAL`) frente a perfiles oficiales RENIEC.
2. **Orden Oficial CVD → PDF Firmable → Firma → Emisión (`memorandosFirma.service.ts` & `memorandoStorage.service.ts`):**
   - `GET /api/v1/documentos/memorandos/firma/estado-mecanismo`: reporta disponibilidad real del verificador PAdES, estado de tabla M59, lector esperado (**Bit4id miniLector EVO**) y ausencia de pasarela ReFirma/hardware local en el servidor.
   - `POST /:id/firma/preparar` + `GET /:id/firma/paquete-pdf`: reserva `CVD` único y estampa QR + CVD (`CvdStampService`) antes de firmar, manteniendo la validación pública CVD inactiva (`valido: false`, `PENDIENTE_EMISION`).
   - `POST /:id/firma/registrar`: transiciona `PENDIENTE_FIRMA` → `FIRMADO` bajo *advisory lock* (`pg_advisory_xact_lock`), idempotencia estricta (`Idempotency-Key` + `sha256_firmado`), almacena el PDF firmado sin alteración post-firma en S3/MinIO + disco local (`memorandoStorage.service.ts`), y ejecuta compensación automática (`eliminarFirmadoCompensatorio`) si ocurre fallo de E/S o BD.
   - `POST /:id/firma/cancelar`: audita eventos de lector/DNIe/PIN sin consumir nuevo correlativo ni romper `PENDIENTE_FIRMA`. El PIN jamás transita por ni se almacena en el backend.
   - Visibilidad y CVD público (`memorandos.auth.ts`, `memorandos.service.ts`, `validadorCvd.controller.ts`): la unidad destinataria (`CI`) y el endpoint público `/api/v1/validador/cvd/:codigo` permanecen bloqueados durante `FIRMADO`; solo tras `EMITIDO` se habilitan. La transición oficial hacia `EMITIDO` sigue bloqueada mientras `aprobado_oficial` operativo siga pendiente.

### 4. Interfaz Web Honesta (`frontend/src/`)
- Actualizados `services/memorandos.service.ts`, `components/documentos/ModalVistaPreviaPdf.tsx`, `pages/documentos/BandejaMemorandosPage.tsx` y `pages/documentos/EditarMemorandoPage.tsx`.
- Incorpora pestañas y distintivos `FIRMADO` / `EMITIDO`, visor de PDF firmado (`GET /:id/pdf-firmado`), tarjeta de evidencia criptográfica PAdES, indicador honesto del mecanismo DNIe/Bit4id sin botones de firma simulada y notificación explícita de que el PIN es exclusivamente local.

### 5. Clasificación Verificada de Pruebas (Base Aislada + MinIO Real — Cero mutación en `sigd_prueba`)
- **Pruebas Criptográficas de Laboratorio (`memorandos-fase5c3.isolated.test.ts` + `tests/helpers/labPadesSigner.helper.ts`):** **33/33 PASS** (Exit Code 0) con certificados X.509/CA de laboratorio y actualización incremental PAdES/PKCS#7 real.
- **Pruebas de Regresión Fases 5C.1 y 5C.2 (`memorandos-fase5c1.isolated.test.ts`, `memorandos-fase5c2.isolated.test.ts`):** **24/24 PASS** y **25/25 PASS** respectivamente.
- **Pruebas de Integración con Firmador Local (ReFirma Invoker / middleware local):** **No ejecutadas / Preparadas**: no existe instancia local de ReFirma Invoker conectada en el entorno servidor; cubierto contractualmente mediante `estado-mecanismo`, entrega binaria `/firma/paquete-pdf`, recepción `/firma/registrar` e incidencias `/firma/cancelar`.
- **Pruebas Reales con DNIe y Lector Físico (Bit4id miniLector EVO):** **Pendiente de Hardware Real** (no ejecutadas por ausencia de tarjeta DNIe física y lector conectado en este entorno).
- **Estado final de `sigd_prueba`:** intacta (max migración **58**, **57** filas en `sigd_migraciones`, `firma_documento_interno` = **no aplicada**, **0** documentos internos, **0** secuencias, siglas `SDA`/`CI`/`DIR` en `aprobado_oficial = false`).

---

## 46. Bitácora de Cierre — Fase 5C.3A: Despliegue Controlado de Migración 59 (20 de Noviembre de 2026)

### 1. Cambios en Migración 59 y Gestor Canónico (`migrate.ts`)
- Se removió `BEGIN;` y `COMMIT;` internos de `backend/migraciones/59_sigd_firma_documento_interno.sql` para mantener atomicidad transaccional completa dentro de `ejecutarMigraciones()` de `backend/src/db/migrate.ts` (evitando cierre prematuro de la transacción del corredor DDL).
- En `backend/src/db/migrate.ts`:
  - Se incorporó `'59_sigd_firma_documento_interno.sql'` al final de `MANIFIESTO_BASELINE` (total **58** entradas para las 59 migraciones históricas por la fusión previa de `06`/`07` en `BASELINE_2026_V1.sql`).
  - Se corrigió `validarContratosFisicosPorHito()` para evaluar hitos `54..59` por nombre efectivo en el ledger (`nombresAplicados`) además del índice numérico, añadiendo la verificación física de **Hito 59**: existencia de `sigd_doc.firma_documento_interno`, 3 FKs, restricciones de unicidad (`uq_firma_doc_interno_documento`, `uq_firma_doc_interno_cvd`), índices (`persona`, `usuario`, `idempotencia`), función `fn_proteger_firma_documento_interno_worm()`, trigger WORM `tr_proteger_firma_documento_interno_worm` activo (`O`/`A`) y privilegios mínimos (`SELECT, INSERT`, sin `UPDATE` ni `DELETE`) para `sigd_app`.
  - Se añadió `59_` en `detectarDriftEspecifico` y en el bloque de guarda anti-drift, y se valida el contrato físico del ledger actualizado antes del `COMMIT` final.

### 2. Ensayo Aislado y Despliegue sobre `sigd_prueba`
- Ensayo previo exitoso sobre `sigd_ensayo_m59_isolated` restaurada desde `sigd_prueba_post_reconciliacion_5b5_20261120_1800.dump`: primera ejecución aplicó únicamente `59_sigd_firma_documento_interno.sql` (`58` registros, `max(id) = 59`), segunda ejecución devolvió `0` migraciones pendientes, trigger WORM activo, privilegios `sigd_app` correctos (`SELECT=t, INSERT=t, UPDATE=f, DELETE=f`), y rollback en base vacía revertido sin errores.
- **Nota de trazabilidad del despliegue en `sigd_prueba`:** El proceso de desarrollo en ejecución continua (`sigd_api`, `tsx watch src/server.ts`, `MIGRATE_ON_BOOT != false`) detectó la actualización de `backend/src/db/migrate.ts` y aplicó atómicamente `59_sigd_firma_documento_interno.sql` sobre `sigd_prueba` a las `2026-11-21 01:03:27.958867+00` (`SHA-256`: `51895d61ce3f1ba72428001c6875b88f094b774fc50d47b7d69228bb73a60e01`), sin reejecutar M01–M58 (`ejecutado_en` de M54–M58 intacto). Una ejecución explícita posterior de `npm --prefix backend run migrate` confirmó idempotencia completa (`0` migraciones pendientes).

### 3. Respaldos Verificados y Restauración Estricta (`C:\SIGD_BACKUPS`)
- **Respaldo pre-M59 válido (5B.5):** `sigd_prueba_post_reconciliacion_5b5_20261120_1800.dump` (`SHA-256`: `4b7cfec5c569336201c5bd975419748094f91cc4c66215d93213b65ada0554d5`). *(Nota: `sigd_prueba_pre_m59_20261120_2005.dump` capturó el instante posterior al reinicio automático de `tsx watch`).*
- **Respaldo post-M59 verificado:** `sigd_prueba_post_m59_20261120_2006.dump` (`1,091,074` bytes, `SHA-256`: `47f9d4a7723d0aa91a70d742077ea932cedd368ab1151119a93e6bb61e155164`), restaurado con éxito mediante `pg_restore --exit-on-error --single-transaction` (**Exit Code 0**), verificando `58` migraciones (`max(id) = 59`), tabla M59 y trigger WORM activo.
- **Estado actual de `sigd_prueba`:** `firma_documento_interno` creada con **0** registros; `documento_interno` = **0**; `secuencia_documental_unidad` = **0**; `expediente` = **414**, `resolucion` = **35**, `firma_digital_documento` = **178**; siglas `SDA`/`CI`/`DIR` en `aprobado_oficial = false`.

### 4. Requisitos Criptográficos y de Hardware Pendientes (Próxima Fase 5C.4 / Hardware)
1. Validación independiente del verificador PAdES ([padesVerifier.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesVerifier.service.ts)) por tercero/herramienta externa estándar (ej. OpenSSL CMS / DSS / Adobe verification).
2. Comprobación en línea o vía CRL/OCSP del estado de revocación de certificados X.509.
3. Garantía en producción de rechazo estricto de certificados de laboratorio/TEST_ONLY (`LABORATORIO_NO_OFICIAL`).
4. Prueba real con tarjeta **DNIe** física y lector **Bit4id miniLector EVO** conectado (PIN ingresado exclusivamente en la estación del usuario, jamás solicitado ni almacenado en SIGD).
5. Integración verificable con el agente firmador local (ReFirma Invoker / middleware PKCS#11).
6. No habilitar emisión oficial ni aceptar certificados simulados como firmas institucionales hasta aprobación formal de siglas y validación de hardware.

---

## 47. Bitácora de Cierre — Fase 5C.4: Emisión, Entrega Institucional y Cierre Funcional de Memorandos (20 de Noviembre de 2026)

### 1. Corrección Crítica de Arranque DDL (`MIGRATE_ON_BOOT`)
- En `backend/src/db/migrate.ts` se exportó `debeEjecutarMigracionesEnArranque(env)` que retorna `true` **únicamente** cuando `(env.MIGRATE_ON_BOOT ?? '').trim().toLowerCase() === 'true'`.
- `backend/src/server.ts` reemplazó `process.env.MIGRATE_ON_BOOT !== 'false'` por `debeEjecutarMigracionesEnArranque(process.env)` y `backend/.env.example` quedó fijado con `MIGRATE_ON_BOOT=false` (`.env` no fue tocado).
- Verificado mediante prueba unitaria (`backend/tests/unit/db/migrate-boot.spec.ts`, **3/3 PASS**) y arranque real controlado contra base temporal aislada pre-M59 (`m59_ejecutada_en_boot = false`, `total_reg = 57`).

### 2. Migración 60 Aditiva Propuesta (NO aplicada a `sigd_prueba`)
- `backend/migraciones/60_sigd_entrega_documento_interno.sql` y `backend/migraciones/rollbacks/60_sigd_entrega_documento_interno_rollback.sql`:
  - `sigd_doc.entrega_documento_interno`: FKs indexadas, `UNIQUE(documento_interno_id)`, estados `PUESTO_A_DISPOSICION` / `RECIBIDO` / `ACUSADO`, `outbox_evento_id`, idempotencia parcial, permisos mínimos `SELECT, INSERT, UPDATE` para `sigd_app`.
  - `sigd_doc.entrega_documento_interno_evento`: bitácora append-only con trigger WORM `tr_proteger_entrega_doc_interno_evento_worm` (`BEFORE UPDATE OR DELETE`) y permisos `SELECT, INSERT` para `sigd_app`.
  - Rollback *fail-closed* cuando existan entregas o eventos; ensayado exclusivamente en bases aisladas (NO integrado en `MANIFIESTO_BASELINE` ni aplicado a `sigd_prueba`).

### 3. Transición `FIRMADO → EMITIDO`, Entrega Institucional, Outbox, CVD y RutaDoc
- `backend/src/domains/docucore/memorandosEmision.service.ts` + `memorandos.auth.ts` + `memorandos.service.ts` + `memorandos.router.ts`:
  - `POST /:id/emitir` valida simultáneamente las 12 precondiciones normativas y criptográficas bajo `pg_advisory_xact_lock` e idempotencia (`Idempotency-Key` + `sha256_firmado_esperado`), rechazando *fail-closed* firmas de laboratorio (`FIRMA_LABORATORIO_NO_OFICIAL`), siglas sin aprobar (`SIGLA_PENDIENTE_APROBACION_OFICIAL`), revocación no comprobable (`REVOCACION_CERTIFICADO_NO_COMPROBABLE`) o revocada (`CERTIFICADO_REVOCADO`), sin modificar nunca el PDF firmado tras la firma.
  - Encola evento durable `'memorando_interno_emitido'` en `sigd_audit.evento_outbox` procesado por `OutboxWorker` + `DestinoSse` (`BusSse`).
  - Bandeja institucional `GET /recibidos`, detalle y trazabilidad `GET /:id/entrega`, confirmación `POST /:id/entrega/recepcion`, acuse `POST /:id/entrega/acuse` y registro automático de `LECTURA_DESTINATARIO`.
  - **Separación de RutaDoc:** Memorandos autónomos no generan movimientos en `sigd_rut.movimiento_tramite`; memorandos con `expediente_id` validan existencia del expediente sin mutar la FSM de RutaDoc ni tocar su WORM.
  - **CVD público (`validadorCvd.controller.ts`):** Mantiene `valido: false` para no emitidos y también para firmas de laboratorio (`FIRMA_LABORATORIO_NO_OFICIAL`); verifica existencia S3/coherencia de CVD antes de confirmar `valido: true` y expone solo metadatos institucionales permitidos (cero DNI/IDs privados).

### 4. Frontend (`frontend/src/`)
- Actualizados `services/memorandos.service.ts`, `pages/documentos/BandejaMemorandosPage.tsx` (selector "Gestión y Emisión" vs "Bandeja de Recepción Institucional", badges de entrega `PUESTO_A_DISPOSICION` / `RECIBIDO` / `ACUSADO`) y `pages/documentos/EditarMemorandoPage.tsx` (emisión oficial en `FIRMADO` oculta/bloqueada cuando faltan siglas oficiales, M60 o firma RENIEC, y trazabilidad WORM + botones de recepción/acuse exclusivamente para destinatarios autorizados en `EMITIDO`).

### 5. Pruebas, Validación Externa PAdES y Estado Final
- `memorandos-fase5c4.isolated.test.ts` (incluyendo **validación externa independiente `openssl cms -verify -binary`** sobre el PKCS#7 y `/ByteRange` reales del PDF): **22/22 PASS** en base temporal aislada + MinIO S3 real.
- Regresiones: `memorandos-fase5c1.isolated.test.ts` **24/24 PASS**, `memorandos-fase5c2.isolated.test.ts` **25/25 PASS**, `memorandos-fase5c3.isolated.test.ts` **33/33 PASS**, `migrate-boot.spec.ts` **3/3 PASS**.
- `backend typecheck`, `backend build` y `frontend build` (`tsc --noEmit && vite build`): **Exit Code 0**.
- Estado final de `sigd_prueba`: intacta (`max_id = 59`, `58` registros en `sigd_migraciones`, `m59 = true`, `m60 = false`, `0` documentos internos, `0` firmas internas, `0` secuencias, siglas `SDA`/`CI`/`DIR` en `aprobado_oficial = false`, `expediente = 414`, `movimiento_tramite = 313`). Rama `B_GERIC`.


---

## 48. Bitácora de Cierre — Fase 5D.1: Motor Documental Institucional Integrado con RutaDoc y OrganiCore (20 de Noviembre de 2026)

### 1. Diagnóstico Verificado del Caso Piloto (`EXP-2026-599002`) en `sigd_prueba`
- `expediente_id = 3ca33795-c678-4350-86ea-0e656fa68f46`, `estado = 'EN_REVISION'`, `area_destino_id = 'a0000000-0000-0000-0000-000000000001'` (`SDA`), `0` filas en `sigd_doc.expediente_tupa_vinculo`, `0` filas en `sigd_rut.estado_actual_expediente`, `0` filas en `sigd_rut.movimiento_tramite`, `0` asignaciones en `sigd_rut.expediente_asignacion`.
- Causas raíz exactas en `evaluarCapacidadesExpediente` (`derivaciones.service.ts`) y `ExpedienteDetallePage.tsx` por las cuales un operador `ESPECIALISTA` en SDA (`especialista_demo` o `demo_dual_suiza`) solo ve **Observar** y **Acumular**:
  1. `derivar.visible = false` (`SIN_FACULTAD_DERIVACION`): `verificarFacultadDerivacion()` exige `DIRECTOR`/`SECRETARIO`/`MESA_PARTES`, perfil con `EXPEDIENTE_DERIVAR` o `responsabilidad_temporal` tipo `'DELEGACION'`; `especialista_demo` solo tiene `'ENCARGATURA'` en SDA y `demo_dual_suiza` no tiene perfil/delegación de derivación.
  2. `enviarAFirma.visible = false` (`ESPECIALISTA_NO_PUEDE_ELEVAR_A_FIRMA`) y `asignar.visible = false` (`SIN_FACULTAD_ASIGNACION`): reservados a `SECRETARIO` o `DIRECTOR`.
  3. `atender.visible = false` (`ROL_SIN_FACULTAD_ATENCION`): el expediente carece de `expediente_tupa_vinculo` (`requiereEvaluacionTecnica = false`).
  4. `secretario_demo` (`SECRETARIO` en SDA) sí posee `DERIVAR.habilitado = true` y `ENVIAR_A_FIRMA.habilitado = true`.

### 2. Migración 61 Propuesta (NO aplicada a `sigd_prueba`)
- `backend/migraciones/61_sigd_motor_documental_y_rutadoc.sql` y `backend/migraciones/rollbacks/61_sigd_motor_documental_y_rutadoc_rollback.sql`:
  - Amplía `sigd_doc.tipo_documento`: operativos `MEM`, `INF`, `PROV` (`exige_firma = false` para `PROV`); en diseño (`es_operativo = false`, `estado_implementacion = 'EN_DISENO'`): `MEM_MULT`, `INF_TEC`, `OFI`, `CART`, `RES`, `ACTA`, `CONST`.
  - Crea `sigd_doc.configuracion_tipo_documento`, `sigd_doc.plantilla_documental`, `sigd_doc.politica_documental_unidad` (con herencia `ltree` estrictamente opt-in vía `aplica_subarbol = true` y `aprobado_oficial = false`), `sigd_doc.regla_actuacion_documental_rutadoc` y `sigd_doc.documento_interno_actuacion_vinculo` (FK compuesta a `sigd_rut.movimiento_tramite(fecha_hora, id_movimiento)` + trigger WORM `tr_proteger_vinculo_actuacion_worm`).
  - Refina `chk_doc_interno_borrador` + trigger `tr_validar_regla_numeracion_doc_interno` para permitir documentos sin numeración correlativa (`PROV`) preservando obligatoriedad estricta en `MEM`/`INF`.
  - Migración 60 (`60_sigd_entrega_documento_interno.sql`) ya es genérica sobre `documento_interno_id` y no requirió cambios.

### 3. Motor General, Políticas y Flujo Contextual RutaDoc
- Backend (`backend/src/domains/docucore/` y `backend/src/domains/rutadoc/`):
  - `motorDocumental.types.ts`, `politicasDocumentales.service.ts`, `motorDocumental.service.ts`, `motorDocumental.router.ts` (montado en `/api/v1/documentos/institucionales`, compatible con `/api/v1/documentos/memorandos`).
  - Parametrización tipológica de `MemorandoPdfService`, `MemorandosService` (incluyendo `consolidarSinFirma` para tipos sin firma ni correlativo), `MemorandosFirmaService` y `MemorandosEmisionService`.
  - Endpoints contextuales RutaDoc: `GET /api/v1/expedientes/:id/contexto-documental` y `POST /api/v1/expedientes/:id/documentos-actuacion` + soporte transaccional de `documento_interno_id` y reglas `OBLIGATORIO | OPCIONAL | NO_REQUIERE` dentro de `POST /api/v1/expedientes/:id/derivar` y `POST /api/v1/expedientes/:id/enviar-a-firma` bajo el mismo `advisory lock`.
- Frontend (`frontend/src/`):
  - `services/motorDocumental.service.ts`, actualización de `ExpedienteDetallePage.tsx` (panel contextual DocuCore, diagnóstico de capacidades y vínculo directo de redacción), `DerivacionModal.tsx` y `EnviarAFirmaModal.tsx` (selector de documento de sustento consolidado), `BandejaMemorandosPage.tsx` (Documentos Institucionales con filtros tipológico, alcance y búsqueda por CUT), `EditarMemorandoPage.tsx` (selector tipológico, buscador por CUT sin copiar UUIDs y consolidación sin firma para `PROV`), `AppRouter.tsx` y `navigation.config.ts`.

### 4. Resultados de Pruebas y Estado Final (Cierre Validado — 21 de Noviembre de 2026)
- **Ciclo de vida Redis y reconocimiento de opciones (`construirApp` / `DocuCore`):**
  - En `backend/src/domains/docucore/dniePreparation.store.ts`, `DniePreparationStore` incorpora `cerrar?(): Promise<void>`, `RedisDniePreparationStore.cerrar()` ejecuta `quit()` con fallback `disconnect()`, y se exportan `crearDniePreparationStorePorDefecto()` y `obtenerDniePreparationStoreActivo()`. En `firmaSession.store.ts`, `RedisFirmaSessionStore.cerrar()` protege `quit()` con fallback `disconnect?.()`.
  - En `backend/src/app.ts`, `construirApp()` unifica un único `prepStore` compartido entre `RutaDoc`, `/api/v1/documentos/memorandos` y `/api/v1/documentos/institucionales` (usando `crearDniePreparationStorePorDefecto()` cuando `REDIS_URL` está presente o el singleton `obtenerDniePreparationStore()` en memoria cuando no hay `REDIS_URL`, respetando `opts.memorandosOptions?.prepStore` y `obtenerDniePreparationStoreActivo()`) y expone `cerrarRecursosApp(app)` / `app.locals.cerrarRecursosApp` para liberar de forma segura e idempotente `RedisFirmaSessionStore` y `prepStorePropio`.
  - Se añadió `esOpcionesMemorandosService()` en `backend/src/domains/docucore/memorandos.service.ts` (reutilizada en `memorandos.router.ts`) para evitar que un objeto `{ prepStore }` sin `s3Client` sea confundido con un `S3Client` al instanciar `MemorandoStorageService`.
- **Compilaciones post-última edición:** `npm --prefix backend run typecheck` (`tsc --noEmit`) y `npm --prefix backend run build` (`tsc -p tsconfig.build.json`) aprobados (**Exit Code 0**); `frontend build` se mantuvo válido de `task-75871` sin modificaciones posteriores en `frontend/`.
- **Suite 5D.1 (`motor-documental-fase5d1.isolated.test.ts`):** Ejecutada post-última edición (incluyendo `cerrarRecursosApp(app)` en `finally`) sobre `sigd_test_5d1_isolated` + `sigd_test_5d1_rollback`: **28/28 PASS (`EXIT_CODE_5D1=0`)**; bases temporales eliminadas al finalizar.
- **Suite 5C.3 (`memorandos-fase5c3.isolated.test.ts`) y conteo de casos 5C.3/5C.4:**
  - Restaurando `sigd_test_5c3_isolated` y `sigd_test_5c3_rollback_check` desde el respaldo pre-M59 válido (`C:\SIGD_BACKUPS\sigd_prueba_post_reconciliacion_5b5_20261120_1800.dump`) con `TEST_ROLLBACK_DATABASE_URL` configurada, obtuvo **33/33 PASS (`EXIT_CODE_5C3=0`)**, pasando incluso la verificación pre-M59 (`Base aislada restaurada sin Migración 59 aún aplicada (pre-test)`) y la prueba de rollback M59 sin relajar aserciones; bases temporales eliminadas al finalizar.
  - Motivo de diferencia en conteos previos: `memorandos-fase5c3.isolated.test.ts` contiene 33 llamadas `afirmar()` (1 condicional bajo `if (process.env.TEST_ROLLBACK_DATABASE_URL)` en líneas 141–156 -> 32 sin esa variable) y `memorandos-fase5c4.isolated.test.ts` contiene 22 llamadas `afirmar()` (1 condicional bajo `if (process.env.TEST_ROLLBACK_DATABASE_URL)` en líneas 168–184 -> 21 sin esa variable). No se eliminaron verificaciones.
  - Suites `5C.1` (`24/24 PASS`), `5C.2` (`25/25 PASS`) y `5C.4` (`21/21 PASS` sin `TEST_ROLLBACK_DATABASE_URL`) conservan sus resultados válidos previos de `task-75825`.
- **Verificación GET contra `sigd_prueba` (sin M60/M61):** En ejecución controlada con `REDIS_URL` activa (`cerrarRecursosApp` + `pool.end()`, `EXIT_CODE_GET=0`) y contra `http://localhost:3000`: `GET /catalogo` (`200`, `tiposCount=1`), `GET /expedientes-buscar?q=EXP-2026-599002` (`200`, `regCount=1`), `GET /unidades-emisoras` (`200`, `regCount=17`), `GET /documentos/institucionales` (`200`, `total=1`), `GET /capacidades` (`200`), `GET /recibidos` (`200`, `total=0`), `GET /:id` sobre `37c9fd4c-3673-4f70-a236-951132c4ab2c` (`200`, `BORRADOR`), `GET /expedientes/:id/contexto-documental` (`200` para especialista y secretario) y `GET /:id/entrega` (`501 MIGRACION_60_NO_APLICADA` controlado en lugar de error SQL no manejado ni cuelgue).
- **Estado final de `sigd_prueba`:** Intacta (`max_mig = 59`, `total_mig = 58`, `m59 = t`, `m60 = f`, `m61_cfg = f`, `m61_vinc = f`, `docs_int = 1` con borrador `37c9fd4c-3673-4f70-a236-951132c4ab2c` intacto, `sec = 0`, `exp = 414`, `movs = 313`), rama `B_GERIC`.

---

## 49. Fase 5D.1B — Despliegue Controlado de Migraciones 60 y 61 (22 de Noviembre de 2026)

### 1. Pre-condiciones e Integración en Gestor Canónico (`migrate.ts`)
- Verificado `MIGRATE_ON_BOOT=false` en `backend/.env` tras reinicio del servidor local (`PID 3844/9300/16544/23152`, `/ready` `200`).
- Integradas `60_sigd_entrega_documento_interno.sql` y `61_sigd_motor_documental_y_rutadoc.sql` en `MANIFIESTO_BASELINE`, `validarContratosFisicosPorHito` (Hitos 60 y 61 con tablas, FKs, índices, triggers WORM, regla de numeración, `aprobado_oficial = false` y privilegios `sigd_app`) y `detectarDriftEspecifico` / guarda anti-drift en `backend/src/db/migrate.ts`, manteniendo `MIGRATE_ON_BOOT` deshabilitado por defecto y sin modificar scripts `01–59`.
- `npm --prefix backend run typecheck`, `npm --prefix backend run build` y `tests/unit/db/migrate-boot.spec.ts` (`3/3 PASS`) aprobados; `tsx watch` recargó sin ejecutar migraciones en arranque.

### 2. Respaldos, Ensayo Aislado y Despliegue Operativo
- **Respaldo previo:** `C:\SIGD_BACKUPS\sigd_prueba_pre_m60_m61_20261122_0807.dump` (`1,091,766` bytes, SHA-256 `d3dee2e4c322c569c0df70209ef48fba11918b3b7819c0b67df8fa01b9ec5a9b`). Restauración estricta en `sigd_test_5d1b_ensayo` con `pg_restore --no-owner --exit-on-error --single-transaction` (`EXIT=0`), doble corrida idempotente de `npm --prefix backend run migrate` (`EXIT=0` / `60` en ledger) y suite `motor-documental-fase5d1.isolated.test.ts` (**28/28 PASS**, `EXIT_5D1_ENSAYO=0`).
- **Aplicación operativa sobre `sigd_prueba`:** `npm --prefix backend run migrate` aplicó `60_sigd_entrega_documento_interno.sql` (`sha256: d14b3ef0e6a7113609038da5d563c2d4750526c52ba2bb3413096bd6434af67e`) y `61_sigd_motor_documental_y_rutadoc.sql` (`sha256: 713fa27125a6af19b2e9519397c1a4d7d1bedcfb9a579d0786ea5259e70eaaf2`) con `EXIT=0`. Segunda ejecución devolvió `(ninguna, ya estaban al día)`, total `60` filas (`max(id) = 61`).
- **Integridad y políticas en `sigd_prueba`:** Borrador MEM `37c9fd4c-3673-4f70-a236-951132c4ab2c` intacto (`BORRADOR`), `emitidos = 0`, `correlativos = 0`, `exp = 414`, `movs = 313`, `entregas = 0`, `vinculos = 0`. Catálogo: `MEM`, `INF`, `PROV` en `OPERATIVO`; `ACTA`, `CART`, `CONST`, `INF_TEC`, `MEM_MULT`, `OFI`, `RES` en `EN_DISENO` (`es_operativo = false`); `SOL` en `SOLO_EXPEDIENTE`; `35` políticas y `8` reglas RutaDoc activas con `aprobado_oficial = false` y siglas `SDA`/`CI`/`DIR` en `aprobado_oficial = false`.
- **Verificación HTTP GET sobre `http://localhost:3000`:** `/catalogo` (`200`, `m61=true`, permisos por actor), `/contexto-documental` (`200` reflejando `especialista_demo`, `secretario_demo` y bloqueo BOLA `director_demo`), `/expedientes-buscar` (`200`), `/unidades-emisoras` (`200`), `/documentos/institucionales` (`200`, `total=1`), `/recibidos` (`200`, `total=0`), `/:id` (`200`, `BORRADOR`), `/:id/entrega` (`404 NOT_FOUND` esperado sin emisión), `/:id/vista-previa-pdf` (`200`, `%PDF-`, `117019` bytes).
- **Respaldo final:** `C:\SIGD_BACKUPS\sigd_prueba_post_m60_m61_20261122_0814.dump` (`1,141,111` bytes, SHA-256 `6681f599ff6c99396cca0fa337398e29e21ac5085419e7e011158adc11efc8c5`), restaurado con éxito (`EXIT=0`) en `sigd_test_5d1b_post_restore` verificando M60/M61, los 4 triggers WORM/numeración y datos completos; bases temporales eliminadas. Rama `B_GERIC`, `188` entradas en `git status -s`.

---

## 50. Fase 5D.2 — Validación Visual y Funcional del Motor Documental Integrado (22 de Noviembre de 2026)

### 1. Defectos detectados en inspección visual y código, y correcciones aplicadas
- **OrganiCore sin cargos inventados ni jefaturas ficticias (`backend/src/domains/docucore/motorDocumental.router.ts`):** `/unidades-emisoras` ahora devuelve `cargo_actor_actual`, `responsable_oficial_vigente` (null cuando no existe en `sigd_org`, ej. `CI`), `firmantes_habilitados` reales (`FIRMA_FIRMAR`) y `actor_es_firmante_en_area`.
- **Formulario documental dinámico real (`frontend/src/pages/documentos/EditarMemorandoPage.tsx`, `frontend/src/services/motorDocumental.service.ts`):**
  - Eliminados textos y cargos hardcoded (`"Responsable / Especialista de Unidad Orgánica"`, `"Despacho / Unidad Destinataria"`, `"Memorando"` fijo en títulos/cuerpo/modal).
  - Filtra `tiposPermitidosArea` por política real (`puede_redactar_en_area !== false`), bloquea visualmente tipos `EN_DISENO` (ej. `?tipo=OFI`) y adapta título, plantilla (`MEMORANDO_A4_V1`, `INFORME_A4_V1`, `PROVEIDO_A4_V1`), placeholders, validación de `expediente_id` obligatorio en `PROV` y avisos de gobernanza (diferenciando tipos sin firma vs con firma).
  - Separa explícitamente **Redactor del documento** vs **Autoridad firmante requerida** con datos reales de OrganiCore.
- **Bandeja e interacción desde Expediente (`BandejaMemorandosPage.tsx`, `ExpedienteDetallePage.tsx`, `DerivacionModal.tsx`, `EnviarAFirmaModal.tsx`):**
  - Corregido empty-state erróneo en *Recibidos*, banner diferencial `OPERATIVO` vs `EN_DISENO` y `pb-24` para eliminar solapamiento con `ChatbotWidget` en desktop y móvil (`390x844`).
  - En `ExpedienteDetallePage.tsx`: botones contextuales por tipo permitido (`+ Redactar MEM/INF/PROV`), política visible por actuación (`DERIVAR`/`ENVIAR_A_FIRMA`/`ATENDER`/`OBSERVAR`), selector inline para asociar documento autónomo existente (`POST /:id/vincular-expediente`) sin mover custodia FSM, e invalidación de `motorDocumentalKeys.contextoExp`.
  - En `DerivacionModal.tsx` y `EnviarAFirmaModal.tsx`: bloque visible permanente de política (`OBLIGATORIO`/`OPCIONAL`), aviso cuando existen documentos aún en `BORRADOR`/`PENDIENTE_FIRMA`, y validación JS bloqueante cuando la regla es `OBLIGATORIO` (que `<form noValidate>` omitía).
- **Trazabilidad RutaDoc vinculada (`trazabilidad.types.ts`, `trazabilidad.repository.ts`, `rutadoc.dto.ts`, `RutaDocTimeline.tsx`):** `GET /api/v1/expedientes/:id/trazabilidad` expone `documentoInternoId`, `documentoInternoTipo`, `documentoInternoNumero`, `documentoInternoAsunto`, `documentoInternoEstado` y `documentoRelacionado` desde `sigd_doc.documento_interno_actuacion_vinculo`, con enlace directo `"Consultar documento →"` en la línea de tiempo.

### 2. Verificaciones y estado final
- **Inspección visual real (pre y post-corrección en `http://localhost:5173`, solo lectura sobre `sigd_prueba`):** `0` errores de consola JS, `0` errores HTTP >=400; verificados `secretario_demo`, `especialista_demo` y `director_demo` (custodia ajena bloqueada), `1280x800` y `390x844`.
- **Suite E2E aislada (`backend/tests/integration/domains/docucore/motor-documental-fase5d2-e2e.isolated.test.ts`):** **11/11 PASS** (`E2E=0`) cubriendo OrganiCore real (0) y casos `A`–`K` (INF en expediente, PROV consolidado sin firma ni correlativo, derivación sustentada + idempotencia + WORM, rechazo obligatorio/BORRADOR, derivación opcional sin documento, bloqueos por rol/custodia ajena/encargatura vencida, consulta desde trazabilidad y DIR, aislamiento autónomo sin movimiento, y rechazo de emisión con firma de laboratorio `LABORATORIO_NO_OFICIAL`).
- **Compilación y pruebas unitarias:** `backend typecheck`, `backend build` (`tsc -p tsconfig.build.json`), `frontend build` (`tsc --noEmit && vite build`) en `0`; `dnie-firma-5i.spec.ts` (`28/28`) y `lecturas-http.spec.ts` (`12/12`) aprobados.
- **Estado `sigd_prueba` y Git:** Intacta (`max_mig = 61`, `total_mig = 60`, `exp = 414`, `movs = 313`, `docs_int = 1`, `sec = 0`, `pol_aprob = 0`, `siglas_aprob = 0`), cero bases `sigd_test_5*` remanentes, rama `B_GERIC` (`188` entradas en `git status -s`).

---

## 51. Fase 5D.2A — Editor Documental Enriquecido con Vista Previa en Tiempo Real (22 de Noviembre de 2026)

### 1. Arquitectura implementada (Backend y Frontend)
- **AST JSON estricto y sanitización XSS sin migración SQL (`backend/src/domains/docucore/documentoContenido.schema.ts`, `memorandos.types.ts`, `motorDocumental.types.ts`, `memorandoStorage.service.ts`):**
  - El contenido enriquecido (`contenido_estructurado?: ContenidoEstructuradoDoc | null`) se valida estrictamente con Zod (`doc`, `paragraph`, `heading`, `bulletList`, `orderedList` incl. `type: null`, `listItem`, `table`, `tableRow`, `tableHeader`/`tableCell` incl. `colspan`/`rowspan`/`colwidth`/`align`, `text` con `bold`/`italic`/`underline`, `hardBreak`) y se almacena junto al cuerpo plano dentro de `MemorandoStorageService`.
  - Si `contenido_estructurado` está ausente (borradores heredados como `37c9fd4c-3673-4f70-a236-951132c4ab2c`), `calcularSha256` produce exactamente el hash heredado garantizando 100% de retrocompatibilidad.
  - Rechaza con HTTP `400` cualquier payload con HTML libre (`contenido_html`), `<script>`, `<iframe>`, `javascript:` o manejadores DOM (`on*=`), además de prohibir tablas (`table`) en documentos `PROV`.
- **Vista previa en vivo stateless y concurrencia optimista (`memorandos.service.ts`, `motorDocumental.service.ts`, `motorDocumental.router.ts`):**
  - Nuevo endpoint `POST /api/v1/documentos/institucionales/vista-previa-pdf` que renderiza el PDF A4 en memoria desde los cambios aún no guardados sin insertar registros, alterar MinIO ni consumir correlativos.
  - `PUT /:id` valida `sha256_esperado` y `actualizado_en_esperado` bajo `FOR UPDATE` devolviendo HTTP `409 CONFLICTO_EDICION_CONCURRENTE` si otro usuario/sesión modificó el borrador, además de mantener el bloqueo `DOCUMENTO_CONGELADO_NO_EDITABLE` tras congelar/consolidar/emitir.
- **Maquetación PDF diferenciada por plantilla y paginación multipágina (`backend/src/domains/docucore/memorandoPdf.service.ts`):**
  - Diferenciación estructural entre `MEMORANDO_A4_V1` (`A`/`DE`/`ASUNTO`, saludo `"Atentamente,"`, caja PAdES), `INFORME_A4_V1` (`PARA`/`DE`, banner `"I. DESARROLLO DEL INFORME..."`, cierre formal de informe) y `PROVEIDO_A4_V1` (franja superior CUT, `UNIDAD CUSTODIA`/`PASE / DESTINO`/`MATERIA`, sección `"DISPOSICIÓN / PROVEÍDO:"`, consolidación de custodia sin firma falsa).
  - Renderizado AST completo con negrita, cursiva, subrayado, alineación (`left`/`center`/`right`/`justify`), listas con viñetas/numeradas y tablas con bordes, repetición de encabezado al cambiar de página y compatibilidad WinAnsi para caracteres especiales (`ñ`, tildes, `N.º`, comillas, `→`).
- **UI Dual Sincronizada (`frontend/src/components/documentos/EditorDocumentalEnriquecido.tsx`, `PanelVistaPreviaA4.tsx`, `EditarMemorandoPage.tsx`, `index.css`):**
  - Editor TipTap v3 (`@tiptap/react ^3.35.0`) compatible con React 19 en escritorio en doble panel (`max-w-[1480px]`, izquierda campos + TipTap, derecha `PanelVistaPreviaA4` con debounce 380 ms y `AbortController`) y en móvil (`390x844`) mediante pestañas `Editor y Campos` | `Vista Previa A4`.
  - Indicador de estado (`Cambios sin guardar` / `Guardando...` / `Guardado`), advertencia `beforeunload`, modal de confirmación al salir (`modal-cambios-sin-guardar`), banner de recarga ante `409`, hidratación automática de borradores heredados de texto plano y ocultamiento de herramientas de tabla cuando el tipo es `PROV`.

### 2. Verificaciones y cierre técnico
- **Builds y Typecheck:** `npm --prefix backend run build` (`tsc -p tsconfig.build.json`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`) aprobados (`exit code 0`).
- **Suite aislada 5D.2A (`editor-enriquecido-fase5d2a.isolated.test.ts`):** **9/9 PASS** (`exit code 0`).
- **Suite aislada 5D.2 (`motor-documental-fase5d2-e2e.isolated.test.ts`):** **11/11 PASS** (`exit code 0`).
- **Inspección visual post-corrección en navegador (`http://localhost:5173`, solo lectura en BD):** Carga directa `/documentos/institucionales/nuevo` OK, hidratación del borrador heredado `37c9fd4c-...` (`"por medio de"`) OK, negrita + lista + tabla 3x3 sincronizadas con `POST /vista-previa-pdf` (`200 OK`), cambio a `PROV` (`Sin tablas (PROV)` + `PROVEIDO_A4_V1`), modal de cambios sin guardar, vista móvil `390x844` sin overflow horizontal, `0` errores JS de consola y `0` respuestas HTTP `>= 400`.

---

## 52. Integración Visual Selectiva Segura en `B_GERIC` — Recorrido Institucional Basado en Evidencia Real (22 de Noviembre de 2026)

### 1. Decisión de Seguridad y Alcance
- La incidencia de exposición en `origin/B_AREVALO` (`backend/.storage`) **permanece bloqueada / NO resuelta**: prohibido hacer `merge`, `cherry-pick`, importar archivos de almacenamiento, migraciones `52–55`, `flujoCertificado`, `AREA_CI_ID = ...0003`, generador PDF paralelo NSP o `notificador-institucional.service.ts`.
- Se implementó únicamente la integración visual independiente sobre `B_GERIC` con contratos limpios, preservando intactos `DocuCore` (`MEM`/`INF`/`PROV`), `RutaDoc` FSM/WORM, `OrganiCore` y `.env` (`MIGRATE_ON_BOOT=false`).

### 2. Implementación Técnica Realizada en `B_GERIC`
- **Servicio backend basado en evidencia (`backend/src/domains/rutadoc/recorridoInstitucional.service.ts`):**
  - `construirRecorridoInstitucional(db, expedienteId, { paraPublico })` expone 4 modos fieles a lo persistido en PostgreSQL sin forzar 6 etapas ni usar búsquedas `ILIKE`:
    1. `WORKFLOW_INSTANCIA_ACTIVA`: usa `workflow_version.pasos` reales (`N` etapas dinámicas) y evidencia comprobable (`historial_pasos`, `movimiento_tramite`, `orden_pago`, `resolucion`, `notificacion_casilla`), verificando monotonicidad (`paso.orden <= paso_actual`).
    2. `RUTA_PREVISTA_SIN_INICIO`: cuando existe configuración en `workflow_procedimiento_config` sin instancia iniciada, separa explícitamente etapas `PREVISTA` del `historialEjecutadoResumen`.
    3. `HISTORIAL_MOVIMIENTOS_RUTADOC`: reconstrucción estricta desde movimientos persistidos en `movimiento_tramite`.
    4. `ESTADO_INICIAL_SIN_MOVIMIENTOS`: muestra una única tarjeta con el estado actual real sin inventar hitos intermedios.
  - Detecta resultados desfavorables exclusivamente mediante estados y códigos estructurados (`OBSERVADO`, `RECHAZADO`, `IMPROCEDENTE`, `CANCELADO`, `codigoResultado = INASISTENCIA_NSP`, etc.), y omite `responsableAsignadoNombre` cuando `paraPublico = true`.
  - Integrado en `GET /api/v1/expedientes/:id/resumen` (`backend/src/domains/rutadoc/rutadoc.controller.ts` → `recorridoInstitucional`) y `ConsultaPublicaService` (`backend/src/domains/tramicore/consultaPublica.service.ts` → `recorridoPublico`).
- **Componentes visuales y utilitarios frontend:**
  - `frontend/src/components/expedientes/RecorridoTramiteStepper.tsx`: stepper adaptativo responsive integrado en `ExpedienteDetallePage.tsx` (bajo Live Tracking) y en `ConsultaPublicaPage.tsx` (`modoPublico`, ocultando responsables y códigos internos de definición).
  - `frontend/src/components/tramite/ConsultaCutIllustration.tsx`: ilustración SVG vectorial institucional en `ConsultaPublicaPage.tsx`.
  - Refinamiento visual de `BandejaTabFilter.tsx` (manteniendo `role="tablist"`, `role="tab"`, `aria-selected`, `underline` y texto accesible) y `ExpedienteTable.tsx` (preservando `obtenerInfoArea`, `FechaRutaDoc` y `aria-label`).
  - `frontend/src/utils/monedaUtils.ts` (`montoEnLetras`, `formatearSoles`) integrado en `ReciboPagoPrintable.tsx` (`SON: ...`) conservando el aviso explícito de comprobante de control interno (no fiscal SUNAT) sin RUC ni QR ficticios.

### 3. Verificaciones Ejecutadas
- **Builds:** `npm --prefix backend run build` (`tsc`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`) con código de salida `0`.
- **Suite aislada backend (`backend/tests/integration/domains/rutadoc/recorrido-institucional.isolated.test.ts`):** **8/8 PASS** en base temporal restaurada desde respaldo post-M61 y eliminada al cierre.
- **No regresión DocuCore (`motor-documental-fase5d2-e2e.isolated.test.ts` y `editor-enriquecido-fase5d2a.isolated.test.ts`):** **11/11 PASS** y **9/9 PASS**.
- **Frontend Vitest:** `RecorridoTramiteStepper.test.tsx` + `BandejaExpedientesPage` + `TesoreriaPage` + `EntregaResultadoCiudadano` + `EntregaSmtpPresencial` + `TrazabilidadCustodiaBandejas` + `ExpedienteSeguimientoCustodia` + `ExpedienteDetalleDocumentosAdjuntos` + `ExpedienteDetallePermisosCoherencia` + `Fase5HPortalesContextos`: **10/10 archivos (85/85 tests) PASS**. *(En el suite completo previo de 111 archivos se detectaron 4 fallos preexistentes de contratos en `rutadoc-g6-04.test.tsx` debidos a las llamadas de `contexto-documental` de la Fase 5D.2).*
- **Navegador (`http://localhost:5173`, solo lectura sobre `sigd_prueba`):** capturas ANTES/DESPUÉS en escritorio `1440x900` y móvil `390x844` verificadas (`/expedientes`, `EXP-2026-599002` con 1 etapa `ESTADO_INICIAL_SIN_MOVIMIENTOS`, `EXP-2026-000148` con 6 etapas `WORKFLOW_INSTANCIA_ACTIVA`, y `/consulta` sin responsables personales ni códigos WF internos), `0` errores de consola JS.
- **Integridad `sigd_prueba` y Git:** Rama `B_GERIC`, `backend/.storage` ausente, `exp = 414`, `movs = 313`, `docs_int = 1`, `sec = 0`.

---

## 53. Cierre de Regresiones G6-04 y Precisión Semántica del Stepper (22 de Noviembre de 2026)

### 1. Diagnóstico de los 4 fallos en `rutadoc-g6-04.test.tsx`
1. `presenta radicación es-PE e identificador secundario completo accesible sin alterar rutas` (`TypeError: Invalid URL` y llamada fuera del expediente).
2. `abre detalle directo, conserva SLA literal y aísla eventos/folios/SLA al navegar A→B` (`TypeError: Invalid URL` y llamada global antes de navegar a `B`).
3. `muestra las cinco capacidades ... en aaaaaaaa-...` (contrato antiguo sin `/contexto-documental` + presencia inesperada de `/documentos/institucionales`).
4. `muestra las cinco capacidades ... en bbbbbbbb-...` (idéntica causa para el segundo expediente `B`).

- **Causas raíz reales en componentes y servicio (`motorDocumental.service.ts` y `ExpedienteDetallePage.tsx`):**
  - `motorDocumental.service.ts` enviaba rutas relativas (`/api/v1/...`) sin `AbortSignal` ni resolución respecto a `apiClient.defaults.baseURL` / `window.location.origin`.
  - `ExpedienteDetallePage.tsx` ejecutaba `useListarDocumentosInstitucionales({ alcance: "AUTONOMOS" })` de forma anticipada al montar (incluso en expedientes concluidos o sin expandir el selector), y lanzaba `useContextoDocumentalExpediente` antes de resolver `detalleData` (`isSuccess`).
- **Contrato de prueba desactualizado en `rutadoc-g6-04.test.tsx`:** el mock `recurso(id, sufijo)` no distinguía `/contexto-documental` y la expectativa estricta del listado en `muestra las cinco capacidades...` no incluía el endpoint legítimo por expediente `/api/v1/expedientes/${id}/contexto-documental`.

### 2. Correcciones aplicadas
- **`frontend/src/services/motorDocumental.service.ts`:** añadido `resolverUrlMotor(ruta)` alineado con `rutaDoc` y propagación de `signal` (`AbortSignal`) en `listarDocumentos` y `obtenerContextoExpediente`.
- **`frontend/src/pages/expedientes/ExpedienteDetallePage.tsx`:** `contextoDocumentalQuery` queda condicionada a `Boolean(id && isSuccess && puedeOperar && !esTitular)`; `documentosAutonomosQuery` pasa a carga bajo demanda (`verAsociarDocAutonomo` al pulsar `+ Asociar documento autónomo existente`, solo en expedientes no concluidos, limpiando el estado al cambiar `id`).
- **`frontend/tests/integration/expedientes/rutadoc-g6-04.test.tsx`:** añadido mock tipado para `/contexto-documental` e incorporado `/api/v1/expedientes/${id}/contexto-documental` en la aserción exacta de lecturas del operador, conservando íntegras las aserciones de aislamiento y URLs (`L162` y `L490` sin relajar).
- **`frontend/src/components/expedientes/RecorridoTramiteStepper.tsx` y `RecorridoTramiteStepper.test.tsx`:** sustituidos los textos ambiguos `0 / 1 etapa` y `6 / 6 etapas` por indicadores semánticos inequívocos:
  - `ESTADO_INICIAL_SIN_MOVIMIENTOS`: `Sin circuito de etapas · 1 registro inicial` (sin barra falsa al 0%).
  - `RUTA_PREVISTA_SIN_INICIO`: `0 completadas · N etapas previstas`.
  - `WORKFLOW_INSTANCIA_ACTIVA` / `HISTORIAL_MOVIMIENTOS_RUTADOC`: `${completadas} de ${totalDefinidas} completadas` (ej. `6 de 6 completadas`) con desglose de iniciadas en curso y pendientes cuando existen.

### 3. Verificaciones finales post-edición
- **Builds:** `npm --prefix frontend run build` (`tsc --noEmit && vite build`) y `npm --prefix backend run build` (`tsc -p tsconfig.build.json`) en código `0`.
- **Vitest enfocada (`rutadoc-g6-04` + `RecorridoTramiteStepper` + 6 suites de detalle/bandeja):** **8/8 archivos (117/117 pruebas) PASS**, incluyendo `rutadoc-g6-04.test.tsx` **52/52 PASS**.
- **Vitest completa (`npm --prefix frontend run test`):** **110 archivos PASS (1000 tests PASS)**, `1 skipped` preexistente (`tramiteTupaLive.test.tsx`), `0` fallos.
- **Integridad:** Rama `B_GERIC`, `sigd_prueba` intacta (`exp = 414`, `movs = 313`, `docs_int = 1`, `sec = 0`), BD preexistente `sigd_test_reconcile_fresh` sin tocar, `backend/.env` (`MIGRATE_ON_BOOT=false`) sin modificar.


---

## 54. Fase RBAC-01 — Laboratorio Aislado de Roles y Documentos (22 de Noviembre de 2026)

### 1. Infraestructura y Aislamiento Estricto (Cero afectación a `sigd_prueba`)
- **Base de datos exclusiva:** `sigd_lab` en Docker PostgreSQL (`172.20.157.19:5432/sigd_lab`), instalada desde cero con las **60 migraciones canónicas** (`01_sigd_audit.sql`..`61_sigd_motor_documental_y_rutadoc.sql`, incluyendo `39_sigd_tupa_pendientes_no_determinados.sql`) mediante `backend/src/tools/lab/install-lab-schema.ts`.
  - *Hallazgos resueltos sin mutar migraciones históricas:* (a) `MIGRATIONS_DIR` relativo resuelto contra `backend/`; (b) carga determinista de `tupa-suiza-2026.staging.json` + enlace de `registro_version_id` entre M28 y M29 (requisito previo de M29 y M49 en BD vacía); (c) pre-inserción de áreas base canónicas `DIR` (`...0002`) y `SDA` (`...0001`) antes de M46/M54.
- **MinIO S3 y respaldo local aislados:** Buckets exclusivos `sigd-lab-expedientes` (`S3_BUCKET`) y `sigd-lab-documentos` (`S3_BUCKET_DOCUMENTOS`), más almacenamiento local en `backend/.lab-storage/documentos-internos` (`MEMORANDO_STORAGE_DIR`). Propagado `obtenerConfiguracionS3()` en `s3.config.ts`, `memorandoStorage.service.ts`, `storage.router.ts`, `dnieFirma.service.ts` y `radicacionVirtual.service.ts` para evitar literales `'sigd-expedientes'`.
- **Redis y SMTP aislados:** Redis lógico separado (`/2` en `REDIS_URL=redis://127.0.0.1:6379/2`, sin tocar DB `0`) y sumidero SMTP local `mailpit` (`sigd_mailpit` en `docker-compose.yml` bajo perfil `lab`: SMTP `:1025`, Web/API `:8025`, sin salida externa).
- **Puertos y configuración excluidos de Git:** `backend/.env.lab` (puerto `:3001`, `SIGD_LAB_MODE=true`) y `frontend/.env.lab` (puerto `:5174`, `VITE_API_BASE_URL=http://localhost:3001/api/v1`) excluidos en `.gitignore` y `backend/.gitignore` (conservando plantillas `.env.lab.example` sin credenciales y `backend/.env` intacto).
- **Guardia fail-closed (`backend/src/tools/lab/labIsolationGuard.ts`):** Aborta ejecución en arranque (`server.ts`/`start-lab.ts`), seed y reset si detecta `NODE_ENV=production`, `sigd_prueba` / cualquier BD distinta de `sigd_lab`, buckets operativos (`sigd-expedientes`/`sigd-documentos`), almacenamiento real (`backend/storage`), Redis DB `0`, SMTP externo (`smtp.gmail.com`, puertos `25`/`465`/`587`, `SMTP_SECURE=true`) o puertos operativos (`3000`/`5173`).

### 2. Seeds Sintéticos y Scripts Operativos (`[LABORATORIO]`)
- **Scripts en `backend/package.json`:** `lab:init` (`init-lab.ts`), `lab:reset` (`reset-lab.ts`, nunca usa `reset-demo-dev.ts` ni desactiva triggers WORM), `lab:seed` (`seed-lab-isolated.ts`), `lab:seed:docs` (`seed-lab-docs.ts`), `lab:start` (`start-lab.ts`).
- **Organización y 10 cuentas sintéticas:** Áreas verificadas `DIR`, `SDA`, `MP`, `TES`, `SEC_ACAD`, `CI`, `COORD_DSI`; 9 cargos y asignaciones personales `[LABORATORIO]`; 2 facultades simuladas (`director_lab` en `DIR`, `subdirector_lab` en `SDA`); 10 usuarios (`admin_tech_lab`, `mesa_partes_lab`, `especialista_lab`, `secretario_lab`, `coord_dsi_lab`, `subdirector_lab`, `director_lab`, `tesorero_lab`, `auditor_lab` en línea base M61 y `ciudadano_lab`).
- **Estado documental inicial:** `EXP-2026-000001` sintético y 3 borradores (`MEM`, `INF` con contenido estructurado TipTap y `PROV` vinculado), `0` correlativos oficiales consumidos (`secuencia_documental_unidad = 0`), `0` resoluciones, `0` firmas en tabla hasta ejecutar flujo simulado.

### 3. Verificaciones Finales de Cierre RBAC-01
- **Compilación y tipos:** `npm --prefix backend run typecheck`, `npm --prefix backend run build` y `npm --prefix frontend run build` (`exit code 0`).
- **Pruebas unitarias de aislamiento y storage:** `labIsolationGuard.test.ts` (**7/7 PASS**) y `storage-presign-headers.spec.ts` (**3/3 PASS**). En `npm --prefix backend run test:unit` global: **98 archivos / 1351 pruebas PASS**, 9 skipped y **3 fallos preexistentes** en `workflow-derivaciones-5g.spec.ts` (`PM-5G-21`, `PM-5G-22`, `PM-5G-27`, módulo no modificado en esta fase).
- **Suite E2E aislada (`rbac01-laboratorio-aislado.isolated.test.ts`):** **10/10 PASS** (guardia, 60/60 migraciones + M39, login de 10 usuarios, acceso a módulos, edición + PDF A4, derivación `PROV` MP→SDA, firma simulada `LAB_CRYPTO_TEST` / `LABORATORIO_NO_OFICIAL` con bloqueo de emisión oficial `422`, captura SMTP en Mailpit `:8025`, persistencia exclusiva en MinIO lab + `.lab-storage` + Redis/2, e inalterabilidad de `sigd_prueba`), seguida de reinicio limpio con `lab:init`.
- **No regresión DocuCore (`motor-documental-fase5d2-e2e.isolated.test.ts`):** **11/11 PASS**.
- **Arranque real `lab:start`:** Backend `:3001/health` y `:3001/ready` (`200 OK`) + Frontend `:5174/` (`200 OK`), luego detenido limpiamente.
- **`sigd_prueba` intacta:** `exp = 414`, `resoluciones = 35`, `docs_int = 1`, `firmas = 178`, `movimientos_worm = 313`, `bitacora_auditoria = 338`, `sigd_migraciones = 60`.


---

## 55. Fase RBAC-02 — Implementación del Nuevo Modelo de Roles y Permisos en `sigd_lab` (22 de Noviembre de 2026)

### 1. Migraciones Aditivas Exclusivas de Laboratorio (M62 y M63)
- **M62 (`backend/migraciones/62_sigd_rbac02_catalogo_permisos.sql` + `_rollback.sql`):** Normaliza `sigd_org.permiso_sistema` a **42 permisos** (39 `ACTIVO` + 3 `COMPATIBILIDAD`: `EXPEDIENTE_LEER`, `FIRMA_FIRMAR`, `TUPA_ACTIVAR` preservados sin romper FKs históricas), agregando permisos granulares de DocuCore (`DOCUMENTO_*`), Expedientes, Tesorería (`DEVOLUCION_*`, `PAGO_*`), Administración (`ROLES_*`, `PERFILES_*`, `PERMISOS_*`, `CONFIGURACION_GLOBAL_*`), Auditoría (`AUDITORIA_GLOBAL_VER`, `PERMISO_COMPARAR_VER`) y Portal Ciudadano (`CIUDADANO_*`).
- **M63 (`backend/migraciones/63_sigd_rbac02_perfiles_operativos.sql` + `_rollback.sql`):** Reutiliza los 9 perfiles existentes sin duplicar e incorpora `COORDINADOR_UNIDAD`, `SUBDIRECTOR_ACADEMICO`, `AUDITOR_INSTITUCIONAL` y `CIUDADANO_PORTAL` (**13 perfiles totales**), con mapeo en `sigd_org.perfil_permiso`.
- **Instalador y seeds aislados (`sigd_lab` únicamente):** `migrate-rbac02-lab.ts`, `install-lab-schema.ts`, script `lab:migrate:rbac02` en `backend/package.json`, `RBAC_STRICT_MODE=true` en `.env.lab`/`.env.lab.example` y mapeo de los **10 usuarios sintéticos `[LABORATORIO]`** en `seed-lab-isolated.ts`.

### 2. Motor Central de Autorización, Compatibilidad Dual y Seguridad
- **`AuthorizationService` + `authorization.types.ts` + `authorization.repository.ts` + `authorization.router.ts`:**
  - `esModoEstrictoAutorizacion()`: fail-safe que se desactiva automáticamente si `DATABASE_URL` apunta a `sigd_prueba` o `sigd_prod`.
  - Endpoints `GET /api/v1/autorizacion/permisos-efectivos`, `GET /api/v1/autorizacion/permisos-efectivos/:usuarioId` y `POST /api/v1/autorizacion/comparar` (procedencia, unidad, alcance, vigencia, custodia, encargaturas vigentes/vencidas y comparación nuevo-vs-puente con bitácora sin PII).
  - Reglas estrictas: vínculo institucional por sí solo no concede operación; `ADMINISTRADOR_SIGD` bloqueado de leer/operar expedientes y firmar; `AUDITOR_INSTITUCIONAL` de solo lectura; `SUBARBOL` no hereda firma ni resolución en unidades subordinadas; custodia de expediente requerida incluso ante `areaObjetivo = null` en `EXPEDIENTE`; lectura transaccional consistente en `obtenerAsignacionPerfilPorId(..., cliente)` (con respaldo a pool para mocks) y bloqueo anti-autoescalamiento.
- **Alineación DocuCore y RutaDoc (`docucore.auth.ts`, `memorandos.auth.ts`, `motorDocumental.router.ts`, `politicasDocumentales.service.ts`, `rutadoc.actor-provider.ts`, `rutadoc.service.ts`, `rutadoc.types.ts`):**
  - Eliminado el bypass automático `esAdminOInstitucional` cuando `RBAC_STRICT_MODE=true`; `TESORERIA` con `GESTOR_TESORERIA` opera dentro de `TES` sin firmar ni invadir otras unidades; `COORD_DSI` (`COORDINADOR_UNIDAD`) prepara firma en su propia unidad mientras `SUBARBOL`/`DIR` no heredan firma subordinada.

### 3. Verificaciones Finales Post-Edición RBAC-02
- **Compilación y tipos:** `npm --prefix backend run typecheck`, `npm --prefix backend run build` y `npm --prefix frontend run build` (`exit code 0`).
- **Suites E2E aisladas en `sigd_lab`:**
  - `rbac01-laboratorio-aislado.isolated.test.ts`: **10/10 PASS** incluso con M62–M63 y `RBAC_STRICT_MODE=true`.
  - `rbac02-modelo-permisos.isolated.test.ts`: **10/10 PASS** (10 perfiles efectivos, segregación Admin Técnico y Auditor, no-herencia de firma `SUBARBOL`/`DIR` en `COORD_DSI`, custodia `SDA`/`MP`/`TES`, encargatura vigente vs vencida, comparador sin PII, anti-autoescalamiento `403`, revocación inmediata auditada en `sigd_audit.bitacora_auditoria`), seguida de reinicio limpio con `lab:init`.
- **No regresión DocuCore aislada:** `motor-documental-fase5d2-e2e.isolated.test.ts` (**11/11 PASS**) y `editor-enriquecido-fase5d2a.isolated.test.ts` (**9/9 PASS**).
- **Unitarias (`npm --prefix backend run test:unit`):** **99 archivos / 1360 pruebas PASS**, 9 skipped (`outbox.spec.ts`), y únicamente los **3 fallos preexistentes conocidos** en `tests/unit/domains/rutadoc/workflow-derivaciones-5g.spec.ts` (`PM-5G-21`, `PM-5G-22`, `PM-5G-27`, módulo no intervenido); `rbac02-modelo-permisos.spec.ts` (**9/9 PASS**) y total autorización (`101/101 PASS`).
- **Integridad inalterada de `sigd_prueba`:** `expedientes = 414`, `resoluciones = 35`, `documentos_internos = 1`, `firmas = 178`, `movimientos_worm = 313`, `bitacora_auditoria = 338`, `sigd_migraciones = 60` (`62_*` ausente = `f`).

---

## 56. Fase RBAC-03 — Administrador Visual de Áreas, Roles y Permisos en `sigd_lab` (23 de Noviembre de 2026)

### 1. Pre-verificaciones y Endurecimiento de Migrador
- Reubicación de scripts rollback (`62_sigd_rbac02_catalogo_permisos_rollback.sql`, `63_sigd_rbac02_perfiles_operativos_rollback.sql`) a `backend/migraciones/rollbacks/` y filtro explícito `!archivo.toLowerCase().includes('rollback')` en `backend/src/db/migrate.ts` (cubierto en `migrate-boot.spec.ts`).
- Validación de `RBAC_STRICT_MODE=true` y `SIGD_LAB_MODE=true` restringidos exclusivamente a `backend/.env.lab` y `backend/.env.lab.example` (sin alterar `backend/.env` ni `sigd_prueba`).

### 2. Backend RBAC-03 (`AuthorizationService` / `OrganizacionService` / Routers)
- Nuevos endpoints bajo `/api/v1/autorizacion` protegidos por `exigirLecturaGobiernoRbac` / permisos de gestión (`authorization.router.ts`, `authorization.service.ts`, `authorization.repository.ts`, `authorization.types.ts`):
  - `GET /permisos-catalogo` (42 permisos agrupados en 7 categorías UI + marcas de `COMPATIBILIDAD` y privilegios críticos).
  - `GET /perfiles-detalle`, `POST /perfiles`, `PUT /perfiles/:id`, `PATCH /perfiles/:id/estado`, `POST /perfiles/:id/duplicar` (duplicación segura sin copiar asignaciones ni privilegios críticos), `PUT /perfiles/:id/permisos`, `GET /perfiles/:id/usuarios`.
  - `GET /organigrama-detalle` (17 áreas vigentes de OrganiCore, jerarquía, jefaturas, personal, perfiles vigentes, encargaturas y competencias documentales).
  - `GET /auditoria` (bitácora WORM RBAC) y separación estricta entre `GET /permisos-efectivos/:usuarioId` (sin disparo automático de comparador por defecto) y `POST /comparar` explícito auditado en `sigd_org.autorizacion_comparacion` sin PII.
- `organizacion.router.ts` y `organizacion.service.ts`: soporte UUID hexadecimal para áreas canónicas (`a0000000-...`) y obligatoriedad de `vigenteHasta` cuando `esTemporal: true` o al invocar el flujo temporal HTTP (`ENCARGATURA | SUPLENCIA | DELEGACION`) después de evaluar las guardas de seguridad (`facultaFirma` y `DIRECTOR`).

### 3. Consola Visual React (`RolesPermisosPage` + `UsuariosPage` + `UsuarioPrivilegiosModal`)
- `frontend/src/services/rbacAdminService.ts`: cliente tipado contra `/api/v1/autorizacion/*` y `/api/v1/organizacion/*`.
- `frontend/src/pages/administracion/RolesPermisosPage.tsx` y componentes modulares en `frontend/src/components/administracion/rbac/` (`OrganigramaInstitucionalPanel.tsx`, `PerfilesOperativosPanel.tsx`, `ArbolPermisosPanel.tsx`, `EncargaturasYAutorizacionPanel.tsx`).
- `frontend/src/pages/administracion/UsuariosPage.tsx` y `frontend/src/components/administracion/UsuarioPrivilegiosModal.tsx`: vista integral de cuenta, vínculos institucionales (no otorgan permisos), área/cargo asignado, perfiles operativos, tabla de permisos efectivos con procedencia/unidad/alcance/vigencia/custodia, encapsulación anti-autoescalamiento y bitácora; mantiene etiqueta canónica `"Privilegios y Cargo"` y modo de solo lectura cuando corresponde.

### 4. Verificaciones Finales Post-Última Edición RBAC-03
- **Compilaciones:** `npm --prefix backend run typecheck`, `npm --prefix backend run build` y `npm --prefix frontend run build` (`exit code 0`).
- **Backend Unit (`npm --prefix backend run test:unit`):** **100 archivos / 1366 pruebas PASS**, 9 skipped (`outbox.spec.ts`), **3 fallos preexistentes conocidos** en `workflow-derivaciones-5g.spec.ts` (`PM-5G-21`, `PM-5G-22`, `PM-5G-27`); incluye nuevo `rbac03-admin-panel.spec.ts` (**5/5 PASS**) y `gobierno-identidades-5e5.spec.ts` (**PASS**).
- **Frontend Unit (`npm --prefix frontend run test -- --run`):** **111 archivos / 1003 pruebas PASS**, 1 skipped (`tramiteTupaLive.test.tsx`); incluye nuevo `RolesPermisosPageRbac03.test.tsx` (**3/3 PASS**), `UsuariosPage.test.tsx` (**9/9 PASS**) y `PanelPrivilegiosYTicket.test.tsx`.
- **Suites E2E aisladas sobre `sigd_lab`:** `rbac01-laboratorio-aislado.isolated.test.ts` (**10/10 PASS**), `rbac02-modelo-permisos.isolated.test.ts` (**10/10 PASS**), `rbac03-admin-ui-y-api.isolated.test.ts` (**9/9 PASS**) y `motor-documental-fase5d1.isolated.test.ts` (**28/28 PASS**), con `lab:init` limpio final (`17` áreas, `42` permisos, `13` perfiles, `10` cuentas sintéticas, `62` scripts hasta M63).
- **Inspección visual en navegador (`http://localhost:5174`, `admin_tech_lab`):** desktop (`1440x900`) y móvil (`390x844`) sin errores de consola/React/red tras corrección responsive (`flex-wrap`/`min-w-0`) del botón `+ Nuevo perfil`. Nota de laboratorio: en `backend/.env.lab`, `#2026!` sin comillas es interpretado por `dotenv` como comentario, por lo que la contraseña efectiva sembrada para `admin_tech_lab` es `LabAdminTech`.
- **Integridad inalterada de `sigd_prueba`:** `expedientes = 414`, `resoluciones = 35`, `documentos_internos = 1`, `firmas = 178`, `movimientos_worm = 313`, `bitacora_auditoria = 338`, `sigd_migraciones = 60` (`62_*`/`63_*` ausente = `f`).

---

## 57. Validación Documental Integral con el Nuevo RBAC en `sigd_lab` (23 de Noviembre de 2026)

### 1. Credenciales con `#` y Limpieza Reproducible de Datos Sintéticos
- Entrecomillado de las 10 variables `LAB_*_PASSWORD` en `backend/.env.lab` y nota explícita en `backend/.env.lab.example` para evitar truncamiento de `#` por `dotenv`.
- Regeneración completa mediante `npm --prefix backend run lab:init` sin reutilizar `reset-demo-dev.ts`, preservando triggers WORM activos y migraciones M01–M63 (62 scripts aplicados).
- Autenticación verificada **10/10** sobre `POST /api/v1/auth/login` sin exponer credenciales en logs, capturas ni reportes.

### 2. Batería E2E Documental RBAC y Ciclo A–O (`validacion-documental-rbac.isolated.test.ts`)
- **Suite creada:** `backend/tests/integration/domains/lab/validacion-documental-rbac.isolated.test.ts` (**8/8 PASS**).
- **Autorización por perfil en backend:** verificación real de los 10 perfiles (`admin_tech_lab` bloqueado en redacción/lectura/preparación/resolución `403`, `mesa_partes_lab` acotado a `MP`, `especialista_lab` redacta/prepara en `SDA` sin firma ni otras áreas, `coord_dsi_lab` redacta en `COORD_DSI`, `subdirector_lab` acotado a `SDA` sin heredar `DIR` ni subordinadas para firma, `director_lab` en `DIR`, `tesorero_lab` en `TES` sin leer ajenos, `auditor_lab` lectura estricta `200`/`403`, `ciudadano_lab` `403`), más denegación inmediata (`403`) tras revocar perfil o vencer encargatura temporal.
- **Ciclo documental A–O y diferenciación estricta de estados:** creación nueva de `MEM`, `INF` y `PROV` (`BORRADOR`), edición AST TipTap (`type: 'doc'`) y reapertura íntegra, vista previa PDF A4 sin consumo de correlativos, vinculación a `EXP-2026-000001`, preparación con numeración (`PENDIENTE_FIRMA` tras aprobar sigla solo en `sigd_lab`), firma PAdES simulada `LAB_CRYPTO_TEST` (`TEST_ONLY` -> `FIRMADO` / `LABORATORIO_NO_OFICIAL`), rechazo fail-closed de emisión oficial (`422 FIRMA_LABORATORIO_NO_OFICIAL`), consolidación directa de `PROV` sin correlativo (`EMITIDO`), derivación/recepción `MP -> SDA`, correo SMTP capturado en Mailpit (`127.0.0.1:8025`), trazabilidad RutaDoc y bitácora WORM intacta.

### 3. Plantillas y Validación en Navegador (`BandejaMemorandosPage` + `EditarMemorandoPage`)
- Catálogo documental intacto: `MEMORANDO_A4_V1`, `INFORME_A4_V1` y `PROVEIDO_A4_V1` operativos sin sustitución silenciosa; el formato visual basado en Ricardo continúa como referencia prototipo no integrada en `MEMORANDO_A4_V1`.
- Navegador (`http://localhost:5174`, `subdirector_lab`): edición en TipTap (`.ProseMirror`), persistencia tras recarga y vista previa PDF A4 (`117,851` bytes / `N.º [BORRADOR SIN EMITIR]`) con `0` errores de consola/React/HTTP.
- Corrección responsive en `frontend/src/pages/documentos/BandejaMemorandosPage.tsx` (`w-full min-w-0`, `flex-wrap`) validada en `390x844` (buscador y filtros contenidos `<= 390px` y scroll horizontal encapsulado dentro de la tabla).

### 4. Verificaciones Finales Post-Última Edición
- **Compilaciones:** `typecheck`, `backend build`, `frontend build` (`exit code 0`).
- **Frontend Unit (`npm --prefix frontend run test -- --run`):** **111/112 archivos PASS** (`1003` passed, `1` skipped en `tramiteTupaLive.test.tsx`, `0` fallos).
- **Backend Unit (`npm --prefix backend run test:unit`):** **100/102 archivos PASS** (`1366` passed, `9` skipped en `outbox.spec.ts`), preservando únicamente los **3 fallos preexistentes** en `workflow-derivaciones-5g.spec.ts` (`PM-5G-21`, `PM-5G-22`, `PM-5G-27`).
- **Suites E2E aisladas en `sigd_lab`:** `validacion-documental-rbac` (**8/8**), `rbac01` (**10/10**), `rbac02` (**10/10**), `rbac03` (**9/9**), seguidas de `lab:init` limpio (`17` áreas, `42` permisos, `13` perfiles, `10` cuentas sintéticas, `1` expediente, `3` borradores, `0` correlativos, `0` firmas, `0` movimientos, `62` scripts) y `sigd_prueba` intacta (`414|35|1|178|313|338|60|f`).

---

## 58. Integración Versionada del Formato Visual de Ricardo en DocuCore (Solo `sigd_lab` · 23 de Noviembre de 2026)

### 1. Migración Aditiva Exclusiva `sigd_lab` (M64) y Registro Versionado
- **`backend/migraciones/64_sigd_lab_plantillas_ricardo_versionadas.sql` + `rollbacks/64_sigd_lab_plantillas_ricardo_versionadas_rollback.sql`:**
  - Añade `plantilla_codigo VARCHAR(50) NOT NULL DEFAULT 'MEMORANDO_A4_V1'` y `plantilla_version SMALLINT NOT NULL DEFAULT 1` + índice `idx_doc_interno_plantilla` en `sigd_doc.documento_interno` (sin reescribir filas históricas ni alterar triggers).
  - Registra en `sigd_doc.plantilla_documental` las plantillas no oficiales exclusivas de laboratorio (`aprobado_oficial = false`, `laboratorio_solo = true`):
    - **`MEMORANDO_A4_V2` (`version = 2`)**: Memorando General A4 multipágina basado en el formato de Ricardo (`origin/B_AREVALO`).
    - **`MEMORANDO_NSP_A4_V1` (`version = 1`)**: Memorándum especializado de Inasistencia a Evaluación (`NSP`) optimizado para 1 página A4.
  - Conserva `sigd_doc.configuracion_tipo_documento` (`MEM -> 'MEMORANDO_A4_V1'`) 100% intacta y por defecto; integrada al manifiesto exclusivo de `backend/src/tools/lab/migrate-rbac02-lab.ts` (`current_database() === 'sigd_lab'`).

### 2. Motor Documental Versionado y Aislamiento NSP en Backend
- **`backend/src/domains/docucore/ricardoMemorandoPdf.helper.ts` + `memorandoPdf.service.ts`:**
  - Composición A4 con márgenes exactos de `25 mm` (`70.87 pt`), doble línea horizontal bajo membrete, lema oficial 2026, bloque administrativo `A / DE / ASUNTO / REFERENCIA / FECHA`, renderizado íntegro del AST TipTap (`paragraph`, `heading`, `bulletList`, `orderedList`, `table`), bloques de firma agrupados (`Atentamente,`), encabezado de continuación y pie `Página X de Y`.
  - Marca de agua `'BORRADOR'` aplicada exclusivamente en vista previa; ausente en PDF congelado `PENDIENTE_FIRMA` listo para sello QR/CVD en franja derecha sin colisiones.
  - `MEMORANDO_A4_V2` es multipágina y rechaza campos `datos_nsp`. `MEMORANDO_NSP_A4_V1` renderiza las 3 secciones especializadas NSP sin jerga interna (`RutaDoc`, `OrganiCore`, `PAdES`, `CVD`) ni determinaciones automáticas de improcedencia.
- **`politicasDocumentales.service.ts`, `memorandos.service.ts`, `memorandos.types.ts`, `motorDocumental.types.ts`:**
  - Bloqueo fail-closed (`422 PLANTILLA_NO_HABILITADA_FUERA_DE_LABORATORIO`) cuando `SIGD_LAB_MODE !== 'true'` y la plantilla no tiene `aprobado_oficial = true`.
  - Congelamiento uniforme entre vista previa (`POST /vista-previa-pdf`, `GET /:id/vista-previa-pdf`) y `prepararParaFirma` / firma simulada PAdES (`LAB_CRYPTO_TEST`).

### 3. Editor TipTap y Bandeja Frontend (`EditarMemorandoPage.tsx`, `BandejaMemorandosPage.tsx`)
- Selector `#plantilla-documental-select` visible para `MEM` cuando el catálogo expone múltiples versiones (`MEMORANDO_A4_V1` por defecto, `MEMORANDO_A4_V2` y `MEMORANDO_NSP_A4_V1` con aviso `"Vista previa de laboratorio · Pendiente aprobación oficial"`).
- Panel estructurado `panel-datos-nsp` renderizado únicamente cuando la plantilla es `MEMORANDO_NSP_A4_V1` (y badge `Ricardo v2` / `NSP v1` en `BandejaMemorandosPage.tsx`).

### 4. Verificaciones Post-Edición (Pendiente Aprobación Visual Humana)
- **Compilaciones:** `typecheck`, `backend build`, `frontend build` (`exit code 0`).
- **Backend Unit (`npm --prefix backend run test:unit`):** **101/103 archivos PASS** (`1372` passed, `9` skipped en `outbox.spec.ts`), preservando únicamente los **3 fallos preexistentes** (`PM-5G-21`, `PM-5G-22`, `PM-5G-27`); incluye `plantillasRicardoVersionadas.spec.ts` (**6/6 PASS**).
- **Frontend Unit (`vitest run`):** **112/113 archivos PASS** (`1004` passed, `1` skipped en `tramiteTupaLive.test.tsx`, `0` fallos); incluye `EditarMemorandoPlantillasRicardo.test.tsx` (**1/1 PASS**).
- **Estado de paleta documental (`ricardoMemorandoPdf.helper.ts`):** Ajustada a paleta monocromática oficial (todo texto, títulos, subtítulos, etiquetas `A/DE/ASUNTO/REFERENCIA/FECHA`, tablas y pie en negro `rgb(0,0,0)`, líneas/bordes en negro y gris oscuro neutro `rgb(0.28,0.28,0.28)`, cero azul, conservando únicamente el color natural del escudo institucional sobre fondo blanco).
- **Suites E2E aisladas en `sigd_lab`:** `plantillas-ricardo-versionadas.isolated.test.ts` (**11/11 PASS**) y `validacion-documental-rbac.isolated.test.ts` (**8/8 PASS**), seguidas de `lab:init` limpio (`M01–M64`) y `sigd_prueba` intacta (`414|35|1|178|313|338|60|false`).

---

## 59. Programa de Estudios Condicional según TUPA en Mesa de Partes (23 de Noviembre de 2026)

- **Regla determinista por metadatos TUPA (`backend/src/domains/tramicore/programaEstudiosTupa.helper.ts`):**
  - `requiereProgramaEstudiosTupa(...)` evalúa `categoria`, `unidadResponsableCodigo`, `codigoRef` y `denominacion`.
  - Exige carrera en procedimientos académicos vinculados (`SDA` / `SEC_ACAD`, como `p4-fila-06` *Certificado de Estudios Superiores*, `p4-fila-07`, `p1-fila-05` *Certificado Modular*, `p4-fila-05`, `p4-fila-10`, `p4-fila-15`, `p5-fila-06`, `p5-fila-07`, `p5-fila-09`, `p5-fila-10`, `p5-fila-18..21`, `p6-fila-04`).
  - Excluye Centro de Idiomas (`CI`, ej. `p1-fila-06` *Certificado de Inglés*), Tesorería (`TES`, ej. `p4-fila-02` *Constancia de No Adeudar*), archivo general (`p5-fila-11` *Devolución de Expediente*), comerciales, productivos e internos.
- **API y Validación Backend (`tupaVersion.repository.ts`, `tramites.controller.ts`, `mesaPartesDigital.service.ts`):**
  - `GET /api/v1/tramites/tupa` expone `requiereProgramaEstudios`, `unidadResponsableCodigo` y `unidadResolutivaCodigo`.
  - Nuevo `GET /api/v1/tramites/programas-estudio` expone las 11 carreras `VIGENTE` reales de `sigd_org.programa_estudio` (incluyendo `MAUT = Mecatrónica Automotriz`).
  - `MesaPartesDigitalService.radicarDigital` exige programa vigente cuando `requiereProgramaEstudios === true` y normaliza a `NULL` cuando `requiereProgramaEstudios === false` (sin persistir residuos).
- **UI `/mesa-partes` (`MesaPartesDigitalPage.tsx`, `procedimientoTupa.ts`, `procedimientosTupa.service.ts`, `tramiteWizard.ts`):**
  - Removida la selección anticipada de carrera de Paso 1 (*Tus datos personales*).
  - En Paso 2 (*Tu trámite*), `"Programa de estudios *"` aparece solo después de elegir procedimiento y exclusivamente cuando `requiereProgramaEstudios === true`, limpia estado residual al cambiar de trámite y omite `programaEstudios` del payload cuando no aplica. Corregida etiqueta de `MAUT` a `Mecatrónica Automotriz`.

---

## 60. Requisitos Documentales Condicionales y Revisión Organizacional (23 de Noviembre de 2026)

### 1. Adjuntos Condicionales en Mesa de Partes (`TAREA A`)
- **Diagnóstico del catálogo TUPA (72 procedimientos en `sigd_doc.tupa_procedimiento` / `tupa_requisito_documental`):**
  - Los 190 requisitos catalogados tienen `estado_homologacion = 'PENDIENTE_HOMOLOGACION'` y `proveniencia = 'DISEÑO_SIGD'`.
  - Entre los 18 `PROCEDIMIENTO_APROBADO` (`genera_expediente = true`), solo `p5-fila-21` (*Traslado Externo*) lista un requisito `DOCUMENTAL` (`Solicitud en FUT dirigida al Director.`, pendiente de homologación); los otros 17 tienen 0 requisitos `DOCUMENTAL` (`FINANCIERO`, `INTERNO` o `DECLARATIVO`).
  - Se propuso la ampliación versionada sin inventar requisitos: separar en versión TUPA borrador los ítems cubiertos por el formulario digital de los adjuntos probatorios reales (especialmente en convalidaciones, traslados, modificación de título y otros institutos) previa homologación de Secretaría Académica.
- **Backend (`tramites.schemas.ts`, `tupaRequisitos.service.ts`, `mesaPartesDigital.service.ts`):**
  - `mesaPartesDigitalSchema.documentos` permite `[]` (`.default([])`) validando `mimeType === 'application/pdf'`.
  - `DtoRequisitosProcedimiento` añade indicadores derivados `requiereAdjuntosObligatorios`, `tienePendientesHomologacion` y `formularioCubreSolicitudPrincipal`.
  - `validarRequisitosObligatorios` bloquea (`REQUISITO_DOCUMENTAL_FALTANTE`) únicamente ante faltantes `DOCUMENTAL`/`CONDICIONAL` obligatorios `HOMOLOGADO`, rechaza `idRequisito` ajeno (`REQUISITO_AJENO_PROCEDIMIENTO`), y permite radicar con `0` archivos (`totalFolios = 0`, Cargo Digital y Orden de Pago íntegros) cuando no existen adjuntos obligatorios homologados.
- **Frontend (`MesaPartesDigitalPage.tsx`, `procedimientosTupa.service.ts`):**
  - Eliminada la exigencia forzada de `"1. Solicitud o Escrito de Petición (Documento Principal)"` duplicada en Paso 3.
  - Diferencia visualmente: adjuntos obligatorios (`Obligatorio *`), pendientes de validación (`Opcional · Pendiente validación TUPA`), opcionales, respaldo opcional voluntario cuando hay 0 requeridos, financieros (informativos + comprobante previo opcional) y no documentales (`INTERNO` / `DECLARATIVO` / `DATO_INTERNO`).
  - Advierte explícitamente antes de limpiar archivos adjuntos residuales al cambiar de procedimiento.

### 2. Revisión Organizacional de Solo Lectura (`TAREA B`)
- Comparación contrastada de las 17 áreas actuales en `sigd_org.area` frente a la Ley N.º 30512 Art. 29 (y D.S. N.º 010-2017-MINEDU), la Calendarización 2026 (`calendarizacion.service.ts`) y el TUPA 2026 del IESTP «Suiza» (`54_sigd_normalizacion_controlada_areas.sql`).
- **Pendiente de confirmación con Lisy / Secretaría Académica:** no se modificaron jerarquías, nombres (`Subdirección Académica` vs `Unidad Académica`), unidades faltantes (`Unidad Administrativa`, `Bienestar y Empleabilidad`, `Investigación`, `Formación Continua`, `Calidad`, `Consejo Asesor`, `CEPRETEC`, `Proyectos Productivos`, `Abastecimiento y Patrimonio`, `Biblioteca`), perfiles ni permisos RBAC.

---

## 61. Cierre de Requisitos TUPA y Preparación Estructural OrganiCore (23 de Noviembre de 2026)

- **Reconciliación exacta del catálogo TUPA en `sigd_lab` (`sigd_doc.tupa_requisito_documental`):**
  - Verificación directa: existen **191** filas activas (`0` inactivas, coincidiendo 1:1 con `sigd_prueba` y con `sum(jsonb_array_length(tupa_procedimiento.requisitos)) = 191`). La mención previa a `"190"` se debió únicamente a un error aritmético de suma (`113 + 43 + 20 + 11 + 4 = 191`).
  - Desglose: `113 FINANCIERO`, `43 INTERNO`, `20 DOCUMENTAL (es_anexo_digital = true)`, `11 AMBIGUO`, `4 DECLARATIVO`; **100%** en estado `PENDIENTE_HOMOLOGACION` (`proveniencia = 'DISEÑO_SIGD'`).
- **Corrección semántica Backend + Frontend (`tupaRequisitos.service.ts`, `mesaPartesDigital.service.ts`, `procedimientosTupa.service.ts`, `MesaPartesDigitalPage.tsx`):**
  - Se incorporó `EstadoHomologacionCatalogoTupa` (`HOMOLOGADO_CON_ADJUNTOS`, `HOMOLOGADO_SIN_ADJUNTOS`, `PARCIALMENTE_HOMOLOGADO`, `PENDIENTE_HOMOLOGACION`, `SIN_REQUISITOS_REGISTRADOS`) evaluado sobre requisitos aplicables con soporte `reglaCondicional` (`programaEstudios` y `tipoPersona`).
  - Prohibido mostrar afirmaciones definitivas como `"Este procedimiento no exige documentos adjuntos obligatorios"` o `"0 archivos requeridos"` cuando existan requisitos en `PENDIENTE_HOMOLOGACION` o sin requisitos homologados.
  - Paso 3, Paso 4 y pantalla de constancia informan explícitamente `"Requisitos documentales pendientes de homologación institucional"` (`Homologación TUPA pendiente`) sin inventar archivos obligatorios ni exigir FUT duplicado, reservando `"Procedimiento confirmado sin adjuntos PDF obligatorios"` exclusivamente para `HOMOLOGADO_SIN_ADJUNTOS`.
- **Preparación OrganiCore (solo lectura + diseño aditivo):**
  - Documentadas las 17 áreas vigentes de `sigd_org.area`, las 27 FK con `ON DELETE RESTRICT`, el trigger `tr_area_set_path` (`fn_area_set_path()`) y la brecha organizacional/terminológica (`SDA` vs `Unidad Académica`) con plan migratorio aditivo futuro **no ejecutado** hasta recibir el organigrama oficial de Secretaría Académica.
- **Validaciones en `sigd_lab` tras la edición final:**
  - `backend typecheck`, `backend build` y `frontend build`: aprobados (`exit code 0`).
  - Backend unitario `tramicore`: `23/23` archivos, `274` pruebas aprobadas, `2` preexistentes omitidas (`cut.spec.ts`), `0` fallos.
  - Pruebas aisladas en `sigd_lab` (`mesa-partes-programa-condicional.isolated.test.ts` + `mesa-partes-adjuntos-condicionales.isolated.test.ts`): `2/2` archivos, `9/9` aprobadas.
  - Frontend Vitest completo: `114` aprobadas, `1` omitida (`tramiteTupaLive.test.tsx`), `0` fallos (`1014` tests PASS).
  - Verificación visual en vivo (`:5174` + `:3001`) en desktop/móvil sin errores de consola/red y limpieza posterior mediante `npm --prefix backend run lab:init`.

---

## 62. Bloque 1: Enrutamiento Institucional Versionado en RutaDoc (`sigd_lab`, 25 de Noviembre de 2026)

- **Diagnóstico de brechas previo a la corrección:**
  - Los 3 workflows activos (`WF_TUPA_DOC_SDA_DIR:V1.0`, `WF_TUPA_DOC_SDA_SDA:V1.0`, `WF_TUPA_DOC_DIR_DIR:V1.0`) fijaban `areaCodigo = 'DIR'` en los pasos 1, 2, 3 y 6, y forzaban el paso 4 a `'SDA'` o `'DIR'`, contradiciendo las unidades reales de `sigd_doc.tupa_procedimiento` en `p4-fila-06`, `p4-fila-07`, `p4-fila-10`, `p4-fila-15`, `p5-fila-06`, `p5-fila-07`, `p5-fila-11` (`SEC_ACAD`), `p1-fila-06` (`CI`) y `p4-fila-02` (`TES`).
  - `sigd_lab` carecía de usuario asignado en Centro de Idiomas (`CI`).
  - `derivaciones.controller.ts` y `derivaciones.service.ts` bloqueaban de forma indiscriminada al rol `TESORERIA` en `recepcionar`/`atender`/`enviar-a-firma` incluso cuando el TUPA designaba explícitamente `unidad_responsable_id = TES` (`p4-fila-02`), y `GESTOR_ADMINISTRATIVO`/`GESTOR_TESORERIA` no tenían `EXPEDIENTE_ATENDER` en `AREA`.
- **Solución implementada (exclusiva `sigd_lab`, compatible hacia atrás con `V1.0`):**
  - **Migración M65 (`backend/migraciones/65_sigd_lab_workflows_enrutamiento_v2.sql` + rollback):**
    - Columna aditiva nullable `sigd_rut.workflow_instancia.pasos_snapshot JSONB NULL` (sin table rewrite ni lock).
    - Versiones `V2.0` (`WF_TUPA_DOC_SDA_DIR:V2.0`, `WF_TUPA_DOC_SDA_SDA:V2.0`, `WF_TUPA_DOC_DIR_DIR:V2.0`) parametrizadas con `rolUnidad` (`RECEPTORA`, `FINANCIERA`, `RESPONSABLE`, `RESOLUTIVA`) migrando únicamente los 18 procedimientos documentarios con workflow; `V1.0` conservadas intactas y los 54 procedimientos dinámicos sin alteración.
    - Permiso `EXPEDIENTE_ATENDER` acotado a `AREA` en `GESTOR_ADMINISTRATIVO` y `GESTOR_TESORERIA` (sin conceder `DOCUMENTO_PREPARAR_FIRMA` ni permisos globales) y políticas provisionales no resolutivas de redacción `INF` en `CI` y `TES`.
  - **Resolvedor dinámico (`workflow.types.ts`, `workflow.repository.ts`, `workflow.service.ts`, `recorridoInstitucional.service.ts`):**
    - `resolverPasosWorkflowPorTupa` resuelve áreas y perfiles por paso desde `tupa_procedimiento` y congela `pasos_snapshot` al vincular `workflow_instancia` (respetando instancias históricas `V1.0` sin `pasos_snapshot` y usando lectura segura `to_jsonb(wi)->'pasos_snapshot'` para compatibilidad con esquemas sin M65).
  - **Competencias acotadas por unidad (`derivaciones.controller.ts`, `derivaciones.service.ts`):**
    - `esTesoreriaCompetenteComoUnidadResponsableTupa` habilita `recepcionar`, `derivar`, `atender` y `enviar-a-firma` para `TESORERIA` únicamente cuando `unidad_responsable_id = areaActualId = actor.unidadOrganicaId` y `AuthorizationService.autorizar` lo valida en modo estricto; mantiene `403` fuera de `TES` y en trámites no financieros.
    - `atenderExpediente` permite atención directa trazable de unidad responsable por `SECRETARIO`/`TESORERIA` cuando no hay asignación previa a otro especialista, manteniendo estricto el bloqueo para `ESPECIALISTA` sin asignación.
  - **Laboratorio (`seed-lab-isolated.ts`, `backend/.env.lab`, `backend/.env.lab.example`):** incorporada la cuenta sintética `centro_idiomas_lab` (`SECRETARIO`, `GESTOR_AREA_ACADEMICA`, `scope = AREA` en `CI`, `LAB_CI_PASSWORD`).
- **Verificaciones ejecutadas tras la edición final:**
  - `backend typecheck`, `backend build` y `frontend build`: `exit code 0`.
  - Unitarios Vitest: `enrutamiento-tupa-workflow.spec.ts` (`6/6`), `permisos-capacidades-coherencia.spec.ts` (`4/4`), `seed-lab.spec.ts` (`4/4`); `workflow-derivaciones-5g.spec.ts` mantiene línea base (`26 passed | 3 failed`: `PM-5G-21`, `PM-5G-22`, `PM-5G-27`).
  - Aisladas en `sigd_lab` (`RBAC_STRICT_MODE=true`): `rbac02` (`10/10`), `rbac03` (`9/9`), `validacion-documental-rbac` (`8/8`, tanto aislada como en secuencia tras `rbac02 -> rbac03`), `recorrido-institucional` (`8/8`) y `bloque1-enrutamiento-rutadoc` (`7/7` cubriendo los 18 procedimientos `V2.0`, Casos A/B/C, BOLA `403`, pago pendiente, firma X.509, `ARCHIVADO`, compatibilidad histórica `V1.0`).
  - **Cierre de validación del Bloque 1 (26 de Noviembre de 2026):**
    - Causa raíz del fallo previo `7/8` en `validacion-documental-rbac` (`noSigla=200, prep=409`): **contaminación entre suites**, causada exclusivamente porque `rbac02-modelo-permisos.isolated.test.ts` activaba `sigd_doc.sigla_documental_area.aprobado_oficial = true` para `DIR`, `SDA` y `COORD_DSI` sin restaurar su estado previo en `finally`. Corregido restaurando el estado previo de `sigla_documental_area` en el bloque `finally` de `rbac02` y `validacion-documental-rbac` sin debilitar aserciones.
    - Auditoría de solo lectura sobre `sigd_prueba` (`428` expedientes, `35` resoluciones, `1` documento interno, `185` firmas, `321` movimientos, `3` `workflow_version`, `18` `workflow_procedimiento_config` activos, `60` migraciones): la diferencia respecto al snapshot histórico `414|35|1|178|313` provino de `12` expedientes / `7` firmas / `8` movimientos generados entre `2026-11-24 04:12:35+00` y `2026-11-24 04:12:41+00` (`23-nov-2026` hora Perú) más `EXP-2026-000154` y `EXP-2026-000155` radicados el `2026-11-24` (antes de iniciar el Bloque 1); `0` filas creadas desde el inicio del Bloque 1 (`2026-11-26 01:00+00`).

---

## 63. Bloque 2: Subsanación Ciudadana de Expedientes (`sigd_lab`, 26 de Noviembre de 2026)

- **Alcance e infraestructura reutilizada (sin segundo motor de subsanaciones):**
  - Reutiliza `TramiCore` (`TupaRequisitosService`, `EntregaExternaService`), `RutaDoc` (`subsanarExpediente`, `ExpedienteObservacionService`, WORM `movimiento_tramite`), `Outbox` (`ExpedienteObservado`, `ExpedienteSubsanado`), `Casilla Electrónica` (`sigd_auth.notificacion_casilla`), `DestinoSse` (`BusSse`) y `Mailpit` SMTP (`sigd_lab`).
- **Migración aditiva exclusiva de laboratorio (`backend/migraciones/66_sigd_lab_subsanacion_ciudadana.sql` + rollback):**
  - Añadidas columnas aditivas instantáneas en `sigd_rut.expediente_observacion` (`numero_constancia`, `canal_subsanacion`, `documentos_subsanacion JSONB`, `fecha_limite_subsanacion`) e índice `idx_exp_obs_constancia`.
  - Ampliado constraint `entrega_registro_envio_tipo_correo_check` para auditar correos `AVISO_OBSERVACION`, `CONFIRMACION_SUBSANACION` y `ALERTA_INTERNA_SUBSANACION`.
- **Backend (`subsanacionCiudadana.service.ts`, `tramites.controller.ts`, `expedienteObservacion.service.ts`, `derivaciones.service.ts`, `derivaciones.controller.ts`, `rutadoc.controller.ts`, `despachador-notificaciones.ts`, `entregaExterna.service.ts`):**
  - `GET /api/v1/tramites/expedientes/:expedienteId/observacion-actual`: consulta observación activa, unidad observadora, plazo, requisitos afectados (`requiereArchivo` vs solo texto) y constancia/historial.
  - `POST /api/v1/tramites/expedientes/:expedienteId/subsanaciones`: mantiene retrocompatibilidad con el contrato unitario 5F `{ idRequisito, evidenciaPreviaId }` e incorpora el flujo ciudadano unificado que acepta respuesta textual (`permiteSoloTexto`) con o sin PDFs válidos (`%PDF-`, max 10 MB, MinIO `sigd-lab-expedientes`, `sigd_doc.documento_adjunto`, foliación en `expediente_documento_folio`, evidencias `'SUBSANADO'`), previene doble envío cuando ya está `SUBSANADO` (`409 SUBSANACION_DUPLICADA`), ejecuta transición canónica `OBSERVADO -> CORRECCION -> SUBSANADO` preservando la custodia en el área que observó y genera constancia trazable descargable (`GET .../subsanaciones/:numeroConstancia/constancia`).
  - Acceso sin cuenta verificable mediante `POST /api/v1/tramites/consulta-publica/:cut/subsanacion/solicitar-acceso` y `confirmar-acceso` (`CUT + documento + OTP correo Mailpit` -> token JWT acotado `typ: 'subsanacion_ciudadana'`), nunca solo por CUT y sin autovincular cuentas por DNI (`id_usuario_creador IS NULL`).
  - `GET /api/v1/expedientes/:id/resumen` incluye `observacionActual` y `historialObservaciones` para la unidad evaluadora; `iniciarRevision` actualiza la observación a `'REVISADO'`.
  - `DestinoCasilla` deposita `'CONSTANCIA'` en Casilla al ocurrir `ExpedienteSubsanado` (solo con `usuario_id` legítimo) y `DestinoEmail` despacha avisos idempotentes vía SMTP (`Mailpit`) sin usar columna inexistente `pj.correo` en `sigd_auth.persona_juridica`.
- **Frontend (`subsanacionCiudadana.service.ts`, `SubsanacionCiudadanaModal.tsx`, `MisExpedientesPage.tsx`, `NotificacionDetailModal.tsx`, `ConsultaPublicaPage.tsx`, `ExpedienteDetallePage.tsx`, `rutadoc.service.ts`):**
  - Portal ciudadano (`MisExpedientesPage`), acceso directo desde notificación `NOTIFICACION_OBSERVACION` en Casilla (`NotificacionDetailModal` -> `?subsanar=`), consulta pública con verificación OTP (`ConsultaPublicaPage`) y panel operativo de revisión/descarga en `ExpedienteDetallePage`.
- **Verificación ejecutada tras la última edición (`sigd_lab`):**
  - `backend typecheck`, `backend build` y `frontend build` (`tsc --noEmit && vite build`): `0` errores.
  - Pruebas unitarias Vitest (`subsanacion-ciudadana.spec.ts`, `tupaRequisitos-5f.spec.ts`, `derivaciones.spec.ts`, `fsm-double-cycle.spec.ts`, `enrutamiento-tupa-workflow.spec.ts`, `permisos-capacidades-coherencia.spec.ts`): `6/6` archivos, `73/73` pruebas aprobadas.
  - Suite E2E `bloque2-subsanacion-ciudadana.isolated.test.ts` en `sigd_lab`: `11/11` PASS; regresión `bloque1-enrutamiento-rutadoc.isolated.test.ts`: `7/7` PASS.
  - Snapshot `sigd_prueba` inalterado antes y después: `428|35|1|185|321|60`.
- **Cierre Funcional del Bloque 2 (`sigd_lab`, 26 de Noviembre de 2026):**
  - Integrada `66_sigd_lab_subsanacion_ciudadana.sql` (`M66`) en `MANIFIESTO_RBAC02_LAB` (`migrate-rbac02-lab.ts`) y actualizada la bitácora `M62–M66` en `install-lab-schema.ts`; verificado con reinicio limpio (`npm --prefix backend run lab:init`, 65 scripts aplicados en `public.sigd_migraciones`, 11 cuentas sintéticas operativas).
  - Endurecimiento anti-enumeración y privacidad OTP: `subsanacionCiudadana.service.ts` responde `404` genérico uniforme ante CUT/DNI/correo inválidos o estado no observable, omite `expedienteId`, `cut` y `estadoActual` en `solicitarAccesoPublico` hasta confirmar el OTP, y envía OTP neutro vía Mailpit sin exponer CUT, nombre ni motivo de observación.
  - Correcciones detectadas y resueltas durante la prueba visual E2E en navegador (`:5174` / `:3001`, escritorio `1440x900` y móvil `390x844`):
    1. `consultaPublica.service.ts`: cambiado `JOIN sigd_tra.tramite tr` por `LEFT JOIN sigd_tra.tramite tr` con `COALESCE(tr.asunto, tv.denominacion_original, e.codigo_expediente)` para evitar falsos `404` en expedientes válidos sin fila auxiliar en `sigd_tra.tramite`.
    2. `cors.middleware.ts`: incorporada `X-Subsanacion-Token, x-subsanacion-token` en `CABECERAS_PERMITIDAS` para permitir el preflight CORS del flujo público verificado por OTP (`observacion-actual`, `subsanaciones`, `constancia`).
  - Verificación integral tras la edición final: `backend typecheck`, `backend build` (`tsc -p tsconfig.build.json`) y `frontend build` (`tsc --noEmit && vite build`) en código `0`; unitarios backend (`4/4` archivos, `63/63` PASS) y frontend Bloque 2 (`6/6` archivos, `21/21` PASS); suites aisladas `sigd_lab` (`bloque2`: `11/11` PASS; `bloque1`: `7/7` PASS); UI en vivo (`EXP-2026-000008` textual 0 archivos, `EXP-2026-000009` PDF + vista funcionario `secretario_lab`, `EXP-2026-000010` Consulta Pública + OTP Mailpit + constancia + seguimiento `SUBSANADO` en escritorio/móvil) con correos únicos en `entrega_registro_envio` y `sigd_prueba` intacta (`428|35|1|185|321|60`).
- **Corrección de finalización limpia de `bloque2-subsanacion-ciudadana.isolated.test.ts` (`sigd_lab`, 26 de Noviembre de 2026):**
  - **Causa raíz demostrada (`process._getActiveHandles` + `netstat`):** quedaban exactamente **2 sockets TCP conectados a Redis (`127.0.0.1:6379`)**: (1) el cliente singleton `redisClient` en `backend/src/core/cache/redis.service.ts` (usado por `rate-limiter.middleware.ts` / caché), sin función de cierre ni invocación en `cerrarRecursosApp(app)`; y (2) el `RedisDniePreparationStore` lazy (`almacenActivo` de `dniePreparation.store.ts`) instanciado por `POST /api/v1/firma/dnie/preparar` porque `app.ts` llamaba a `crearRouterDnieFirma(pool)` sin compartirle `prepStoreEfectivo`.
  - **Corrección:** agregada `cerrarRedisClient()` en `backend/src/core/cache/redis.service.ts`, recibido `prepStore?: DniePreparationStore` en `crearRouterDnieFirma(pool, prepStore)` (`dnieFirma.router.ts`), inyectado `prepStoreEfectivo` en `app.ts` e invocada `cerrarRedisClient()` dentro de `cerrarRecursosApp(app)` (sin `process.exit(0)` ni cierres globales).
  - **Validación:** `bloque2-subsanacion-ciudadana.isolated.test.ts` ejecutada en `sigd_lab` finalizó automáticamente en ~13 s con **`11/11 PASS` y `exit code 0`**, `backend typecheck` y `backend build` en `0`, `0` tareas en `Background Tasks` y `0` procesos asociados vivos en Windows.

### 64. Bloque 3: Atención de Solicitudes Comerciales y Productivas (`sigd_lab`, 26 de Noviembre de 2026)
- **Alcance exclusivo:** Solo 2 procedimientos piloto comerciales `BIEN_PRODUCTIVO` (`genera_expediente = false`, códigos `SOL-2026-XXXXXX`, sin crear expedientes CUT ni modificar los otros 52 procedimientos dinámicos ni el TUPA ni `sigd_org.area`):
  - **Caso A — `p3-fila-01`** (*Venta de Patos Pichones, de acuerdo al Tamaño*, variantes oficiales `HEMBRAS` S/ 30.00 y `MACHOS` S/ 40.00) -> asignación provisional a `COORD_PAGR` (`Coordinación de Producción Agropecuaria`, `coord_pagr_lab`).
  - **Caso B — `p2-fila-09`** (*Venta de Mangos (Ciento)*, precio base S/ 15.00 / Ciento) -> asignación provisional a `COORD_MFOR` (`Coordinación de Manejo Forestal`, `coord_mfor_lab`).
- **Migración aditiva exclusiva `sigd_lab` ([67_sigd_lab_solicitudes_comerciales.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/67_sigd_lab_solicitudes_comerciales.sql)) + rollback:**
  - Crea `sigd_doc.configuracion_atencion_comercial` (versionada, `es_provisional_lab=true`), `sigd_doc.solicitud_comercial_historial` (bitácora idempotente e inmutable), `sigd_doc.solicitud_comercial_autorizacion` (vínculo DocuCore/papeleta de salida).
  - Amplía aditivamente `sigd_doc.solicitud_tramite_dinamico` (`area_asignada_id`, `config_comercial_id`, `variante_codigo`, `precio_unitario_aplicado`, cantidades `solicitada/disponible/ofrecida/aceptada/entregada`, `version_concurrencia`, `idempotency_key_radicacion`, `autorizacion_salida_estado/ref`, `papeleta_doc_interno_id`) y ensancha `estado` a `VARCHAR(50)` + `chk_solicitud_dinamica_estado`.
  - Habilita `sigd_tra.orden_pago.solicitud_dinamica_id` (haciendo `expediente_id` nullable con `chk_tra_orden_pago_origen` e índice único parcial `uq_tra_orden_pago_sol_principal_activa`) y extiende `sigd_tra.entrega_registro_envio` para `ACTUALIZACION_SOLICITUD_COMERCIAL`.
- **Autorización de salida institucional (honestidad técnica):** El requisito #3 del TUPA (*Papeleta de Autorización de salida Firmada por Unidad Administrativa, Proyectos Productivos y Abastecimiento y Patrimonio*) permanece en estado `PENDIENTE_CONFIGURACION_INSTITUCIONAL` porque esas unidades orgánicas no existen aún en `sigd_org.area`. La entrega física está bloqueada con `409 AUTORIZACION_SALIDA_PENDIENTE` hasta contar con autorización válida (`POST /autorizacion-salida-lab` estrictamente acotado a `SIGD_LAB_MODE=true && PG_DATABASE=sigd_lab` para validación sintética en laboratorio).
- **Backend y Frontend:**
  - Backend: [tupa.catalogo-reglas.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tupa.catalogo-reglas.ts) (`SOLICITUD_COMERCIAL` solo para `CODIGOS_COMERCIALES_PILOTO`), [atencionComercial.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/atencionComercial.service.ts), [atencionComercial.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/atencionComercial.router.ts), integración en [tramites.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.controller.ts), [tesoreria.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tesoreria/tesoreria.repository.ts) / [tesoreria.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tesoreria/tesoreria.service.ts) (`confirmarPago` transita `PENDIENTE_PAGO -> PAGADA -> PENDIENTE_AUTORIZACION_SALIDA` y emite Outbox), [despachador-notificaciones.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts) y [seed-lab-isolated.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/seed-lab-isolated.ts) (13 cuentas incluyendo `coord_pagr_lab` y `coord_mfor_lab`).
  - Frontend: [tupaFormulariosConfig.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/data/tupaFormulariosConfig.ts), [TupaDynamicFormModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/tramite/TupaDynamicFormModal.tsx), [atencionComercial.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/atencionComercial.service.ts), [BandejaComercialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/comercial/BandejaComercialPage.tsx), [ConsultaComercialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/ConsultaComercialPage.tsx) y sección comercial en [MisExpedientesPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MisExpedientesPage.tsx).
- **Validación ejecutada en `sigd_lab`:**
  - `bloque3-atencion-comercial.isolated.test.ts`: **7/7 PASS**, salida automática `exit code 0`.
  - Regresiones E2E: `bloque1-enrutamiento-rutadoc.isolated.test.ts` (**7/7 PASS**, `exit code 0`) y `bloque2-subsanacion-ciudadana.isolated.test.ts` (**11/11 PASS**, `exit code 0`).
  - Unitarios backend (`bloque3-comercial.spec.ts`, `subsanacion-ciudadana.spec.ts`, `tupaRequisitos-5f.spec.ts`, `tesoreria.spec.ts`): **4/4 archivos, 64/64 PASS**.
  - Unitarios frontend (`Bloque3AtencionComercial.test.tsx`, `SubsanacionCiudadanaBloque2.test.tsx`): **2/2 archivos, 5/5 PASS**.
  - `backend typecheck`, `backend build` y `frontend build` con `exit code 0`; `sigd_prueba` íntegra (`428|35|1|185|321|60`).

### 65. Cierre Funcional en Navegador del Bloque 3 (`sigd_lab`, 26 de Noviembre de 2026)
- **M67 y rollback verificados:** [67_sigd_lab_solicitudes_comerciales.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/67_sigd_lab_solicitudes_comerciales.sql) (`sha256: 4e992a3efbb6aa348c4de191214a8d0d2a6c6da54ae99460badb065e9f8e4dbc`) y [67_sigd_lab_solicitudes_comerciales.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/67_sigd_lab_solicitudes_comerciales.rollback.sql), registrados en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts) e [install-lab-schema.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/install-lab-schema.ts).
- **Verificación en navegador (`http://localhost:5174` + Mailpit `http://localhost:8025`):**
  - **Escritorio (`1366x900`) — Caso A (`p3-fila-01` Patos Pichones -> `COORD_PAGR`):** radicación desde `/tupa` seleccionando variante `MACHOS` (S/ 40.00 x 3 = S/ 120.00) sin PDF ni expediente CUT (`SOL-2026-000012`); bandeja Agropecuaria (`coord_pagr_lab`) registra disponibilidad `3/3` (`DISPONIBILIDAD_CONFIRMADA`); aceptación ciudadana (`ciudadano_lab` en `/mis-expedientes`) genera orden `PAG-2026-000013` (`PENDIENTE_PAGO`); bloqueo de entrega verificado en `PENDIENTE_PAGO`; confirmación de cobro en `/tesoreria` (`tesorero_lab`, `EFECTIVO`, recibo `REC-2026-000013`, aviso `"RECIBO INTERNO DE TESORERÍA — NO ES COMPROBANTE SUNAT"`, y simulador `QR Automático` etiquetado `"Sandbox demo · no procesa dinero real"` bloqueado `409` en `localhost` sin HTTPS); paso a `PENDIENTE_AUTORIZACION_SALIDA` con entrega bloqueada; validación sintética de laboratorio (`PAP-LAB-2026-000012`) -> `LISTA_PARA_ENTREGA`; entrega (`3`) y cierre -> `CERRADA`.
  - **Móvil (`390x844`) y Escritorio — Caso B (`p2-fila-09` Mangos -> `COORD_MFOR`):** radicación anónima en móvil desde `/tupa` (`SOL-2026-000013`, 4 Cientos); bandeja Forestal (`coord_mfor_lab`) muestra únicamente `SOL-2026-000013` (sin ver Pichones de Agropecuaria) y registra oferta parcial `2/4` (`PENDIENTE_CONFIRMACION_CIUDADANO`, S/ 30.00); consulta pública OTP en móvil (`/consulta-comercial`) sin exponer datos antes del OTP, validación de OTP vía Mailpit (`http://localhost:8025`) y aceptación generando `PAG-2026-000014`; cobro asistido Yape en `/tesoreria` (`REC-2026-000014`); papeleta sintética `[sigd_lab]` (`PAP-LAB-2026-000013`) y cierre -> `CERRADA` confirmado finalmente en `/consulta-comercial` móvil.
  - Nota funcional detectada (comportamiento actual): `/mesa-partes` muestra exclusivamente los 18 trámites `DOCUMENTARIO` (`EXP-...`), mientras que los procedimientos comerciales `SOL-*` (`p3-fila-01`, `p2-fila-09`) se inician desde `/tupa` ("Solicitar servicio").
- **Correcciones puntuales tras la navegación:**
  - Eliminado `<HeaderInstitucional />` duplicado (ya provisto por `MainLayout` en `App.tsx`) en [BandejaComercialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/comercial/BandejaComercialPage.tsx) y [ConsultaComercialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/ConsultaComercialPage.tsx).
  - Evitado enlace roto `/expedientes/null` en [TesoreriaPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tesoreria/TesoreriaPage.tsx) (`puedeAbrirDetalleExpediente(expedienteId?: string | null)`) y ajustado `DtoOrdenPago.expedienteId: string | null` en [tesoreria.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/tesoreria.service.ts).
  - Añadido test unitario de bloqueo `PROHIBIDO_FUERA_LAB` en [bloque3-comercial.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/bloque3-comercial.spec.ts).
- **Seguridad cross-área, TUPA y validación final:**
  - Pruebas HTTP en vivo contra `:3001`: `coord_mfor_lab` -> `SOL-2026-000012` GET/POST (`403`), `coord_pagr_lab` -> `SOL-2026-000013` GET (`403`), `coord_dsi_lab` -> `/bandeja` GET (`403`).
  - `tupa_tarifa_variante` (`HEMBRAS` 30.00 / `MACHOS` 40.00 `OFICIAL`) y `tupa_registro_version` (`TUPA 2026`, `APROBADO`), con requisitos en `sigd_doc.tupa_requisito_documental` marcados `PENDIENTE_HOMOLOGACION`.
  - Tras las ediciones finales: backend unitarios (**2/2 archivos, 28/28 PASS**), frontend unitarios (**2/2 archivos, 5/5 PASS**), `backend typecheck` (`0`), `frontend build` (`0`, 2533 módulos), `npm --prefix backend run lab:init` (`0`), `bloque3-atencion-comercial.isolated.test.ts` (**7/7 PASS**, `exit code 0`), puertos `3001`/`5174` libres, `0` tareas en `Background Tasks` y `sigd_prueba` intacta (`428|35|1|185|321|60`).

### 66. Bloque 4A: Requerimientos Internos de Bienes y Servicios (`sigd_lab`, 26 de Noviembre de 2026)
- **Alcance piloto:** Flujo interno entre áreas (caso `COORD_DSI` solicitando `2` bidones de agua), reutilizando DocuCore (`documento_interno`, `tipo_documento = 'REQ_INT'`, `secuencia_documental_unidad`), OrganiCore, RBAC, Outbox y Casillero Interno, **sin** TUPA comercial, **sin** expedientes CUT (`EXP-*`), **sin** crear áreas oficiales inexistentes ni inventar firmas.
- **Migración aditiva exclusiva `sigd_lab` ([68_sigd_lab_requerimientos_internos.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/68_sigd_lab_requerimientos_internos.sql)) + rollback ([68_sigd_lab_requerimientos_internos.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/68_sigd_lab_requerimientos_internos.rollback.sql)):**
  - Permite `sigd_doc.documento_interno.area_destinataria_id NULL` cuando la autoridad/unidad destino aún está pendiente institucionalmente (compatibilidad `LEFT JOIN sigd_org.area ad` en `memorandos.service.ts` y `motorDocumental.service.ts`).
  - Inserta `REQ_INT`, `REQUERIMIENTO_INTERNO_A4_V1` (`aprobado_oficial = FALSE`, `laboratorio_solo = TRUE`), sigla provisional `'COORD-DSI'` (`aprobado_oficial = FALSE`) y políticas `REDACTAR`/`EMITIR` únicamente para `COORD_DSI` sobre `REQ_INT`.
  - Crea `sigd_doc.configuracion_requerimiento_circuito` (`REQ_INT_COORD_DSI_PILOTO` dejando autorización y abastecimiento/almacén en `PENDIENTE_CONFIGURACION_INSTITUCIONAL`), `sigd_doc.requerimiento_interno`, `sigd_doc.requerimiento_interno_item`, `sigd_doc.requerimiento_interno_sustento` y `sigd_doc.requerimiento_interno_historial`.
- **Implementación Backend y Frontend:**
  - Backend: [requerimientoInternoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientoInternoPdf.service.ts), [requerimientosInternos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientosInternos.service.ts), [requerimientosInternos.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientosInternos.router.ts), [app.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/app.ts) y [despachador-notificaciones.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts) (`RequerimientoInternoActualizado` -> Casillero Interno en `sigd_auth.notificacion_casilla`, sin envío de correo ni fuga a ciudadanos).
  - Frontend: [requerimientosInternos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/requerimientosInternos.service.ts), [RequerimientosInternosPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/RequerimientosInternosPage.tsx), [navigation.config.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/config/navigation.config.ts) y [AppRouter.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/routes/AppRouter.tsx) (`/requerimientos-internos`).
- **Validación ejecutada en `sigd_lab`:**
  - `bloque4a-requerimientos-internos.isolated.test.ts`: **`7/7 PASS`**, `exit code 0`.
  - Regresiones E2E tras `lab:init` limpio (`M01–M68`, `67` scripts): `bloque1-enrutamiento-rutadoc.isolated.test.ts` (**`7/7 PASS`**, `exit code 0`), `bloque2-subsanacion-ciudadana.isolated.test.ts` (**`11/11 PASS`**, `exit code 0`), `bloque3-atencion-comercial.isolated.test.ts` (**`7/7 PASS`**, `exit code 0`).
  - Unitarios backend (**`5/5` archivos, `22/22` PASS**) y frontend (**`3/3` archivos, `6/6` PASS**); `backend typecheck`, `backend build` y `frontend build` en `0`; `0` tareas en `Background Tasks`; `sigd_prueba` íntegra (`428|35|1|185|321|60`).

### 67. Cierre Funcional y Visual en Navegador del Bloque 4A (`sigd_lab`, 26 de Noviembre de 2026)
- **Error corregido durante la navegación:** [requerimientosInternos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/requerimientosInternos.service.ts) usaba `BASE = '/documentos/requerimientos-internos'` en lugar de `/api/v1/documentos/requerimientos-internos` (provocando HTTP `404` porque `env.ts` normaliza `VITE_API_BASE_URL` al origen). Corregido a `/api/v1/documentos/requerimientos-internos` y validado en vivo.
- **Recorrido visual verificado en escritorio (`1366x900`) y móvil (`390x844`) sobre `http://localhost:5174/requerimientos-internos`:**
  - `coord_dsi_lab` (`COORD_DSI`): crea borrador `"Solicitud interna de 2 bidones de agua"` (`BORR-REQ-2026-000001`, sin correlativo), edita borrador, descarga PDF A4 (`HTTP 200`), emite asignando **`REQ-INT N.º 000001-2026-IESTP-SUIZA/COORD-DSI`** -> `PENDIENTE_REVISION`, desaparecen controles de edición/emisión, visible en `ENVIADOS`.
  - **Recepción y destinatario real:** con `area_destinataria_id IS NULL` en requerimiento y `documento_interno`, los usuarios de `SDA` (`subdirector_lab` y `especialista_lab`, por `REQ_INT_COORD_DSI_PILOTO.unidad_revision_area_id` provisional en lab) reciben el requerimiento en `RECIBIDOS` (`director_lab` y `coord_pagr_lab` ven `0`) y los avisos en **Casillero Interno** (`notificacion_casilla`). `subdirector_lab` observó (`OBSERVADO`), `coord_dsi_lab` consultó Casillero Interno en móvil (`390x844`), marcó leída y respondió la observación retornando a `PENDIENTE_REVISION` con historial completo.
  - **Seguridad y bloqueos verificados en vivo:** `coord_pagr_lab` (`403` por ID y bandeja vacía), `ciudadano_lab` (`/acceso-denegado`, `403` API y sin avisos en `/casilla`), edición post-emisión (`409`), auto-aprobación `coord_dsi_lab` (`403`), aprobación `subdirector_lab`/`director_lab` (`409 AUTORIDAD_NO_CONFIGURADA`), entrega `director_lab` (`409 UNIDAD_ABASTECIMIENTO_NO_CONFIGURADA`).
  - **PDF A4 validado:** `595.28 x 841.89` pt, provisional lab explícito sin firmas inventadas, sin correlativo en borrador, correlativo al emitir y SHA-256 inmutable coincidente entre descargas y BD (`96d37eff8adbf63f19a9c1b9ad544610832e747bd323260a01f4e370456ee65a`).
  - **Pruebas finales y estado limpio:** `Bloque4aRequerimientosInternos.test.tsx` (`1/1 PASS`), `frontend build` (`0`), `lab:init` (`0`), puertos `3001`/`5174` libres, `0` Background Tasks y `sigd_prueba` intacta (`428|35|1|185|321|60`).

### 68. Bloque 4B-1: Preparación del Circuito de Autorización, Abastecimiento, Entrega y Conformidad (`sigd_lab`, 26 de Noviembre de 2026)
- **Alcance y preservación institucional:** Se amplió técnicamente el modelo, motor de transiciones y vista `/requerimientos-internos` sin activar aprobaciones/entregas reales ni inventar áreas inexistentes (`sigd_org.area = 17`), manteniendo `REQ_INT_COORD_DSI_PILOTO` v1 con autoridades aprobadora, ejecutora, entrega y conformidad en `NULL` (`PENDIENTE_CONFIGURACION_INSTITUCIONAL`).
- **Migración M69 exclusiva `sigd_lab` ([69_sigd_lab_requerimientos_circuito_avanzado.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/69_sigd_lab_requerimientos_circuito_avanzado.sql)) + rollback ([69_sigd_lab_requerimientos_circuito_avanzado.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/69_sigd_lab_requerimientos_circuito_avanzado.rollback.sql)):**
  - Registrada en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts) e [install-lab-schema.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/install-lab-schema.ts) (`M01–M69`, `68` scripts).
  - Amplía `sigd_doc.configuracion_requerimiento_circuito` (`unidad_ejecutora_area_id`, `unidad_entrega_area_id`, `entrega_confirmada_institucional`, `etapa_entrega_estado_defecto`, `conformidad_cargo_codigo`, `conformidad_perfil_codigo`, `conformidad_confirmada_institucional`, `documentos_requeridos_por_actuacion`, `permisos_por_transicion` e índices parciales en FK).
  - Amplía `sigd_doc.requerimiento_interno` (`etapa_entrega_estado`, `motivo_solicitud_correccion`, `ultima_clave_idempotencia`, `documento_conformidad_sustento_id` y `chk_req_int_estado` con `'CORRECCION_SOLICITADA'`).
  - Amplía `sigd_doc.requerimiento_interno_item` (`disponibilidad_informada`, `saldo_pendiente`, `motivo_atencion_parcial`, `motivo_rechazo`, `evidencia_sustento_id` con índice FK) y crea `sigd_doc.requerimiento_interno_entrega` (entrega/recepción, `estado_bien`, `conformidad_estado`, `cantidades_inmutables`, `uq_req_entrega_idemp`, cierre e índices en todas las FK).
- **Motor Backend ([requerimientosInternos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientosInternos.service.ts) y [requerimientosInternos.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientosInternos.router.ts)):**
  - `resolverAutorizacion`: soporta `APROBAR`, `RECHAZAR`, `OBSERVAR` y `SOLICITAR_CORRECCION` con SoD estricto (`403`), pertenencia orgánica (`403`), permiso RBAC específico por transición (`403`), documentos requeridos (`409`), concurrencia (`versionEsperada` -> `409`), idempotencia, motivo obligatorio en no-aprobación (`400`), cantidades aprobadas por ítem y bloqueo real `409 AUTORIDAD_NO_CONFIGURADA` mientras falte configuración oficial.
  - `registrarAbastecimiento`: diferencia `cantidad`, `cantidad_aprobada`, `disponibilidad_informada`, `cantidad_atendida` (`<= cantidad_aprobada`) y `saldo_pendiente`, exige motivo en atención parcial o rechazo sin tocar stock ficticio y bloquea `409 UNIDAD_ABASTECIMIENTO_NO_CONFIGURADA` si falta confirmación institucional.
  - `registrarEntregaYConformidad` y `registrarConformidad`: exige autorización previa (`409`), respeta tope `<= cantidad_aprobada`, previene doble entrega por `clave_idempotencia`, preserva cantidades inmutables, exige actor competente de la unidad receptora/cargo/perfil (`403`) y exige evidencia documental antes de cerrar en `CERRADO` (`400`), manteniendo bloqueo `409` sin unidad confirmada.
- **Frontend ([requerimientosInternos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/requerimientosInternos.service.ts) y [RequerimientosInternosPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/RequerimientosInternosPage.tsx)):**
  - Muestra las 4 etapas (`Revisión Técnica`, `Autorización Institucional`, `Abastecimiento / Ejecutora`, `Entrega y Conformidad`), unidad competente o `Pendiente de configuración institucional`, motivos de bloqueo, columnas de cantidades diferenciadas (`Solicitada`, `Autorizada`, `Disp. Inf.`, `Atendida`, `Saldo Pend.`), panel de solo lectura `"Circuito institucional previsto"` y ausencia de botones operativos sin competencia.
- **Pruebas y verificación:**
  - Rollback M69 (`exit code 0`) + `npm --prefix backend run lab:init` (`0`, `68` scripts `M01–M69`).
  - `backend typecheck` (`0`), `backend build` (`0`), `frontend build` (`0`).
  - Unitarios: [bloque4b1-circuito.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque4b1-circuito.spec.ts) (`4/4 PASS`), [Bloque4aRequerimientosInternos.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque4aRequerimientosInternos.test.tsx) (`1/1 PASS`) y [Bloque4b1CircuitoPage.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque4b1CircuitoPage.test.tsx) (`1/1 PASS`).
  - E2E aisladas en `sigd_lab` (salida automática `0`): [bloque4b1-preparacion-circuito.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque4b1-preparacion-circuito.isolated.test.ts) (**`8/8 PASS`**), `bloque4a` (**`7/7 PASS`**), `bloque3` (**`7/7 PASS`**), `bloque1` (**`7/7 PASS`**) y `bloque2` tras `lab:init` limpio (**`11/11 PASS`**). `0` tareas pendientes y `sigd_prueba` intacta (`428|35|1|185|321|60`).

### 69. Bloque 5A: Certificado de Estudios (`p4-fila-06`) e Integración Documental Académica (`sigd_lab`, 26 de Noviembre de 2026)
- **Inspección de datos académicos reales vs faltantes (`p4-fila-06`):**
  - **Disponibles:** expediente (`sigd_tra.expediente`, CUT `EXP-...`), solicitante (`sigd_auth.persona` / `persona_natural`: nombre, DNI), programa de estudios (`sigd_org.programa_estudio`: código, nombre oficial, nivel y duración 6 semestres), TUPA `p4-fila-06`, validación financiera (`sigd_tra.orden_pago`) y trazabilidad RutaDoc (`MP -> TES -> SEC_ACAD -> DIR`).
  - **Faltantes institucionales:** no existe módulo académico ni actas de notas integradas (faltan periodo académico, semestres/unidades didácticas, calificaciones, créditos y código de estudiante/REGISTRA MINEDU), falta formato institucional oficial homologado, falta sigla documental oficial para `SEC_ACAD` y competencia de firma/emisión oficial para certificados.
- **Migración M70 exclusiva `sigd_lab` ([70_sigd_lab_certificado_estudios.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/70_sigd_lab_certificado_estudios.sql)) + rollback ([70_sigd_lab_certificado_estudios.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/70_sigd_lab_certificado_estudios.rollback.sql)):**
  - Registrada en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts) e [install-lab-schema.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/install-lab-schema.ts) (`M01–M70`, `69` scripts).
  - Crea `CERT_ESTUDIOS` y plantilla `CERTIFICADO_ESTUDIOS_A4_V1` (`aprobado_oficial = FALSE`), política `REDACTAR` únicamente para `SEC_ACAD` (sin conceder `EMITIR` ni `FIRMAR`, y sin tocar memorandos ni resoluciones), más tablas indexadas `sigd_doc.certificado_estudios_borrador` y `sigd_doc.certificado_estudios_historial`.
- **Implementación Backend y Frontend:**
  - Backend: [certificadoEstudiosPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudiosPdf.service.ts) (A4 con marca `SIN VALIDEZ OFICIAL — LABORATORIO`, modo honesto `NO_INTEGRADO` o modo `DEMO_SINTETICA_LAB` explícito en lab), [certificadoEstudios.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudios.service.ts), [certificadoEstudios.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudios.router.ts) y montaje `/api/v1/documentos/certificados-estudios` en [app.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/app.ts). Conecta sin exigir Resolución Directoral mediante `VINCULACION_BORRADOR` en `documento_interno_actuacion_vinculo` y bloquea cualquier intento de emisión, firma o entrega oficial (`409` / `403`).
  - Frontend: [certificadoEstudios.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/certificadoEstudios.service.ts), [CertificadoEstudiosPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/CertificadoEstudiosPanel.tsx) e integración condicional en [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx) (sin botones de firma/emisión oficial).
- **Validación ejecutada en `sigd_lab`:**
  - Rollback M70 (`exit code 0`), `npm --prefix backend run lab:init` (`0`, `69` scripts `M01–M70`), `backend typecheck` (`0`), `backend build` (`0`), `frontend build` (`0`).
  - Unitarios: [bloque5a-certificado.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5a-certificado.spec.ts) (**`4/4 PASS`**) y [Bloque5aCertificadoEstudiosPanel.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/Bloque5aCertificadoEstudiosPanel.test.tsx) (**`1/1 PASS`**).
  - E2E aisladas (salida `0`): [bloque5a-certificado-estudios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5a-certificado-estudios.isolated.test.ts) (**`7/7 PASS`**) y [bloque1-enrutamiento-rutadoc.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque1-enrutamiento-rutadoc.isolated.test.ts) (**`7/7 PASS`**). `0` tareas en segundo plano y `sigd_prueba` intacta (`428|35|1|185|321|60`).

### 70. Cierre Funcional y Visual en Navegador del Bloque 5A (`sigd_lab`, 26 de Noviembre de 2026)
- **Recorrido visual verificado en escritorio (`1366x900`) y móvil (`390x844`) sobre `http://localhost:5174` (`sigd_lab`):**
  - Sesión institucional con `secretario_lab` (`SEC_ACAD`) en el expediente `EXP-2026-000002` (`p4-fila-06`): confirmación visual de pago `S/ 124.00` (`REC-2026-000001`), custodia `EN_REVISION` en `Secretaría Académica (SEC_ACAD)`, datos verificables (`Ciudadano Solicitante [LABORATORIO]`, DNI `90000010`, `Administración de Empresas (ADE) — 6 semestres`) y lista explícita de 7 requisitos/datos académicos faltantes.
  - Creación de borrador provisional sin marcar `DEMO` (`PENDIENTE_VALIDACION_INSTITUCIONAL (v1)`), `BORRADOR SIN CORRELATIVO DEFINITIVO`, código verificable `CERT-LAB-EXP-2026-000002-14A082`, SHA-256 `653dd49320e59e3ee5d94e679269152c528dd19b71f5dd51502b3ef63069926e`, trazabilidad v1 y cero botones habilitados de firma o emisión oficial tanto en escritorio como en móvil (`390x844`, sin desbordamientos horizontales).
- **Errores detectados en navegador y corregidos:**
  1. [CertificadoEstudiosPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/CertificadoEstudiosPanel.tsx): usaba `window.open` sobre URL `blob:`, bloqueado en webviews embebidos. Reemplazado por modal en línea (`role="dialog"` con `<iframe src={blobUrl}>` y enlace directo `Descargar PDF`), verificado en navegador con descarga efectiva de `CERTIFICADO-PROVISIONAL-EXP-2026-000002-v1.pdf` (`117281` bytes) y marca visible `SIN VALIDEZ OFICIAL — LABORATORIO`.
  2. [certificadoEstudios.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudios.service.ts) y [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts): al abrir `Ver PDF A4` desde el panel vinculado DocuCore (`GET /api/v1/documentos/memorandos/borradores/:id/vista-previa-pdf`) respondía `500 CONTENIDO_DOCUMENTAL_NO_ENCONTRADO` porque `sha256_preliminar` se usaba en almacenamiento de memorandos JSON. Se dejó `documento_interno.sha256_preliminar` intacto en preparación de certificados y se delegó `CERT_ESTUDIOS` en `obtenerBorradorPorId` / `generarVistaPreviaPdf` hacia `obtenerPdfPorDocumentoInterno`, verificado después en navegador con `HTTP 200`, `0` errores de consola y `0` HTTP `500/404`.
- **Validación final tras las correcciones:**
  - `backend typecheck` (`0`), `backend build` (`0`), `frontend build` (`0`, `2537` módulos).
  - Unitarios: [bloque5a-certificado.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5a-certificado.spec.ts) (`4/4 PASS`) y [Bloque5aCertificadoEstudiosPanel.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/Bloque5aCertificadoEstudiosPanel.test.tsx) (`1/1 PASS`, incluyendo apertura modal y descarga).
  - E2E aisladas: [bloque5a-certificado-estudios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5a-certificado-estudios.isolated.test.ts) (**`7/7 PASS`** con verificación explícita del endpoint DocuCore `/vista-previa-pdf` `HTTP 200`) y [bloque1-enrutamiento-rutadoc.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque1-enrutamiento-rutadoc.isolated.test.ts) (**`7/7 PASS`**). `sigd_prueba` íntegra (`428|35|1|185|321|60`), puertos `3001`/`5174` libres y `0` tareas pendientes.

### 71. Bloque 5B-1: Oficios Institucionales en `sigd_lab` (`OFI` / `OFICIO_A4_V1`, 27 de Noviembre de 2026)
- **Migración M71 exclusiva `sigd_lab` ([71_sigd_lab_oficios_institucionales.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/71_sigd_lab_oficios_institucionales.sql)) + rollback ([71_sigd_lab_oficios_institucionales.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/71_sigd_lab_oficios_institucionales.rollback.sql)):**
  - Registrada en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts) e [install-lab-schema.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/install-lab-schema.ts) (`M01–M71`, `70` scripts en ledger).
  - Habilita `OFI` en `sigd_doc.configuracion_tipo_documento` (`estado_implementacion='OPERATIVO'`, `es_operativo=TRUE`, `entrega_tipo='MIXTA'`, `flujo_aprobacion='AUTORIDAD_UNIDAD'`, `aprobado_oficial=FALSE`) y activa la plantilla `OFICIO_A4_V1` (`vigente=TRUE`, `aprobado_oficial=FALSE`, rótulo `SIN VALIDEZ OFICIAL — LABORATORIO`).
  - Extiende `chk_doc_interno_estado` y `chk_doc_interno_borrador` para incluir `PENDIENTE_REVISION` sin correlativo ni numeración, añade índice único parcial `uq_doc_interno_numeracion_unidad`, siglas provisionales (`aprobado_oficial=FALSE`) para `SEC_ACAD`, `COORD_PAGR`, `COORD_MFOR`, `MP`, `TES`, `28` reglas RBAC `OFI` (`DIR` y `SDA` `DIRECTOR` habilitados únicamente para flujo sintético de laboratorio; especialistas y demás unidades sin facultad de emisión) y tablas indexadas `sigd_doc.oficio_institucional_detalle` y `sigd_doc.oficio_institucional_historial`.
- **Backend y Frontend (reutilizando DocuCore, editor TipTap institucional y bandeja):**
  - Backend: [oficiosInstitucionales.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/oficiosInstitucionales.types.ts), [oficioPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/oficioPdf.helper.ts) (A4 institucional `595.28x841.89`, paginación multipágina, bloques y tablas TipTap, `OFI-TRZ-...`, sin correlativo en borrador/revisión y sin sellos ni firmas inventadas), [oficiosInstitucionales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/oficiosInstitucionales.service.ts), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts), [memorandoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoPdf.service.ts), [memorandoStorage.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoStorage.service.ts) (preservando artefacto WORM congelado al pasar de `PENDIENTE_FIRMA` a `EMITIDO`) y rutas en [motorDocumental.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.router.ts) (bloqueo `422 AUTORIDAD_OFICIO_NO_CONFIRMADA` en `/preparar-firma` oficial y `403 AUTO_OTORGAMIENTO_FACULTAD_PROHIBIDO`).
  - Frontend: [PanelOficioInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelOficioInstitucional.tsx), [BandejaMemorandosPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/BandejaMemorandosPage.tsx), [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts) y [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/motorDocumental.service.ts).
- **Verificación ejecutada tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run typecheck` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarios: [bloque5b1-oficios.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5b1-oficios.spec.ts) (`4/4`), [Bloque5b1OficiosInstitucionales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque5b1OficiosInstitucionales.test.tsx) y [EditarMemorandoPlantillasRicardo.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/EditarMemorandoPlantillasRicardo.test.tsx) (`2/2` archivos, `2/2` tests).
  - Navegador en `http://localhost:5174` (`1366x900` y `390x844`): flujo completo `especialista_lab` -> `PENDIENTE_REVISION` -> `subdirector_lab` -> emisión sintética `OFICIO N.º 000001-2026-IESTP-SUIZA/SDA [LAB]`, descarga PDF HTTP `200`, remisión preparada `PREPARADA_EXTERNA · MESA_PARTES_EXTERNA`, bloqueo post-emisión y `0` errores HTTP `404`/`500` ni de consola.
  - E2E aisladas limpias en `sigd_lab` (con `npm --prefix backend run lab:init` entre suites): [bloque5b1-oficios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b1-oficios.isolated.test.ts) (**`6/6 PASS`**), [bloque5a-certificado-estudios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5a-certificado-estudios.isolated.test.ts) (**`7/7 PASS`**), [plantillas-ricardo-versionadas.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/plantillas-ricardo-versionadas.isolated.test.ts) (**`11/11 APROBADOS`**) y [bloque1-enrutamiento-rutadoc.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque1-enrutamiento-rutadoc.isolated.test.ts) (**`7/7 PASS`**). `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `3001`/`5174` libres y `0` tareas pendientes. No se iniciaron Constancias ni Resoluciones Directorales.

### 72. Bloque 5B-2: Constancias Institucionales en `sigd_lab` (`CONST` / `CONSTANCIA_A4_V1`, caso piloto `p4-fila-02`, 27 de Noviembre de 2026)
- **Inspección previa de fuentes y datos reales:**
  - **Disponibles:** expediente (`sigd_tra.expediente` + CUT), vínculo TUPA `p4-fila-02` (*Constancia de No Adeudar (Para fines de Titulación)*, S/ 16.50, `MP -> TES -> DIR`, flujo V2.0 `WF_TUPA_DOC_DIR_DIR:V2.0`), solicitante (`sigd_auth.persona` / `persona_natural`), programa de estudios (`sigd_org.programa_estudio`) y órdenes/recibos TUPA (`sigd_tra.orden_pago`, estado `CONFIRMADO`).
  - **Faltantes:** módulo de Biblioteca (préstamos/devoluciones), inventario/adeudos de Laboratorios y Talleres, módulo de cuentas por cobrar estudiantiles históricas (un pago TUPA confirmado no acredita ausencia de otras obligaciones), formato oficial `CONSTANCIA_A4_V1` homologado y autoridad oficial de firma confirmada (`politica_documental_unidad` tenía `0` reglas `CONST`).
- **Migración M72 exclusiva `sigd_lab` ([72_sigd_lab_constancias_institucionales.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/72_sigd_lab_constancias_institucionales.sql)) + rollback ([72_sigd_lab_constancias_institucionales.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/72_sigd_lab_constancias_institucionales.rollback.sql)):**
  - Registrada en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts) e [install-lab-schema.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/install-lab-schema.ts) (`M01–M72`, `71` scripts en ledger).
  - Habilita `CONST` (`OPERATIVO` solo en `sigd_lab`, `aprobado_oficial = FALSE`) y `CONSTANCIA_A4_V1` (`vigente = TRUE`, `aprobado_oficial = FALSE`, `SIN VALIDEZ OFICIAL — LABORATORIO`), inserta políticas `REDACTAR`/`REVISAR` por unidad manteniendo `PREPARAR_FIRMA = []` y `EMITIR = []` para todas las unidades (sin otorgar facultades de firma ni emisión oficial ni competencias a Tesorería sobre otras áreas), y crea tablas indexadas `sigd_doc.constancia_institucional_detalle`, `sigd_doc.constancia_verificacion_area` y `sigd_doc.constancia_institucional_historial`.
- **Implementación Backend y Frontend (reutilizando DocuCore, editor y bandeja):**
  - Backend: [constanciasInstitucionales.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/constanciasInstitucionales.types.ts), [constanciaPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/constanciaPdf.helper.ts) (A4 sobrio en negro, marca `SIN VALIDEZ OFICIAL — LABORATORIO`, matriz de verificaciones pendientes y correlativo definitivo en `NULL`), [constanciasInstitucionales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/constanciasInstitucionales.service.ts), integración en [memorandos.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.types.ts), [motorDocumental.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.types.ts), [memorandoStorage.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoStorage.service.ts), [memorandoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoPdf.service.ts), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts) y rutas en [motorDocumental.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.router.ts).
  - Frontend: [PanelConstanciaInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelConstanciaInstitucional.tsx), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/motorDocumental.service.ts), [BandejaMemorandosPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/BandejaMemorandosPage.tsx), [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx) y panel de enlace en [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx).
- **Verificación ejecutada tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run typecheck` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarios: [bloque5b2-constancias.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5b2-constancias.spec.ts) (`3/3`) y frontend [Bloque5b2ConstanciasInstitucionales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque5b2ConstanciasInstitucionales.test.tsx), [Bloque5b1OficiosInstitucionales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque5b1OficiosInstitucionales.test.tsx) y [EditarMemorandoPlantillasRicardo.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/EditarMemorandoPlantillasRicardo.test.tsx) (`3/3` archivos, `4/4` tests).
  - Navegador (`http://localhost:5174`, `1366x900` y `390x844`): flujo `ciudadano_lab` radica `p4-fila-02` (`EXP-2026-000002`), `tesorero_lab` confirma pago `REC-2026-000001`, crea constancia `CONST-TRZ-2026-D23B3553` (`v1 -> v2`), solicita verificación -> `VERIFICACION_INCOMPLETA` (`BIBLIOTECA`/`LABORATORIOS_TALLERES` en `NO_INTEGRADA`), registra `TESORERIA_FINANCIERA` como `CONFORME` manteniendo bloqueadas las demás áreas y el estado global en `VERIFICACION_INCOMPLETA`, rechazo esperado `422` en emisión oficial, descarga PDF `200`, `director_lab` revisa bandeja y vista móvil `390x844` sin desbordamiento horizontal ni errores `404/500`/consola, y `EXP-2026-000002` permanece abierto.
  - E2E aisladas limpias en `sigd_lab` tras `lab:init`: [bloque5b2-constancias.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b2-constancias.isolated.test.ts) (**`7/7 PASS`**), [bloque5b1-oficios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b1-oficios.isolated.test.ts) (**`6/6 PASS`**), [bloque5a-certificado-estudios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5a-certificado-estudios.isolated.test.ts) (**`7/7 PASS`**) y [bloque1-enrutamiento-rutadoc.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque1-enrutamiento-rutadoc.isolated.test.ts) (**`7/7 PASS`**). `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `3001`/`5174` libres y `0` tareas en segundo plano. No se iniciaron Resoluciones Directorales.

---

### 73. Cierre Técnico y Visual Bloque 5B-3, Fase 2A — Resoluciones Institucionales en DocuCore (`sigd_lab`, rama `B_GERIC`)

- **Migración M73 (exclusiva de `sigd_lab`, con rollback verificado):**
  - [73_sigd_lab_resoluciones_institucionales.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/73_sigd_lab_resoluciones_institucionales.sql) y [73_sigd_lab_resoluciones_institucionales.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/73_sigd_lab_resoluciones_institucionales.rollback.sql), incorporada en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts).
  - Habilita `RES` (`OPERATIVO` solo en `sigd_lab`, `aprobado_oficial = FALSE`) y `RESOLUCION_A4_V1` (`aprobado_oficial = FALSE`), crea tablas indexadas `sigd_doc.resolucion_institucional_detalle` y `sigd_doc.resolucion_institucional_historial` (trigger WORM en UPDATE/DELETE), e inserta políticas explícitas **deny-by-default** en `sigd_doc.politica_documental_unidad` (`SEC_ACAD` redactar, `SDA` redactar/revisar, `DIR` redactar/revisar con `PREPARAR_FIRMA`/`FIRMAR`/`EMITIR` = `[]`).
- **Backend DocuCore (`RES` sin firma/emisión/numeración oficial):**
  - Evaluación **deny-by-default** exclusiva para `RES` en [politicasDocumentales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/politicasDocumentales.service.ts) y [memorandos.auth.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.auth.ts) (prohíbe `PREPARAR_FIRMA`/`FIRMAR`/`EMITIR`, `AUDITOR_INSTITUCIONAL`, ciudadanos, herencia implícita `SIN_POLITICA_RESTRICTIVA` y alias `REVISAR -> REDACTAR`).
  - Contratos, servicio transaccional con SoD y PDF provisional A4: [resolucionesInstitucionales.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionesInstitucionales.types.ts), [resolucionesInstitucionales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionesInstitucionales.service.ts), [resolucionPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionPdf.helper.ts) (cintillo y marca de agua `SIN VALIDEZ OFICIAL — LABORATORIO` en todas las páginas, correlativo `NULL`, sin CVD ni firma) e integración en [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts), [memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts), [memorandosEmision.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosEmision.service.ts), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts) (vinculación con custodia activa en expediente sin mover a `EN_FIRMA`) y [motorDocumental.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.router.ts).
- **Frontend DocuCore:**
  - [PanelResolucionInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelResolucionInstitucional.tsx), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/motorDocumental.service.ts), [BandejaMemorandosPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/BandejaMemorandosPage.tsx) y [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx).
- **Verificación tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run typecheck` (`0`), `npm --prefix backend run build` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarios: `18/18` archivos DocuCore backend (`272/272`, incluyendo [bloque5b3-resoluciones-fase2a.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5b3-resoluciones-fase2a.spec.ts) `3/3`) y `4/4` archivos DocuCore frontend (`6/6`, incluyendo [Bloque5b3ResolucionesFase2a.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque5b3ResolucionesFase2a.test.tsx) `2/2`).
  - E2E aisladas limpias en `sigd_lab` tras `lab:init`: [bloque5b3-resoluciones-fase2a.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b3-resoluciones-fase2a.isolated.test.ts) (**`9/9 PASS`**), [bloque5b2-constancias.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b2-constancias.isolated.test.ts) (**`7/7 PASS`**), [bloque5b1-oficios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b1-oficios.isolated.test.ts) (**`6/6 PASS`**) y [bloque1-enrutamiento-rutadoc.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque1-enrutamiento-rutadoc.isolated.test.ts) (**`7/7 PASS`**).
  - Navegador (`http://localhost:5174`, `1366x900` y `390x844`): flujo `secretario_lab` creación `RES` -> descarga PDF provisional (`200`) -> vinculación `EXP-2026-000002` -> envío a revisión -> observación/devolución `director_lab` -> nueva versión `secretario_lab` (`v1 -> v2 -> v3`, `RES-TRZ-2026-A417EFE1`), botones firma/emisión `disabled`, `0` errores consola y `0` HTTP >= 400. Circuito heredado `sigd_doc.resolucion` y `sigd_prueba` (`428|35|1|185|321|60`) intactos. **Fase 2B NO iniciada.**

---

### 74. Cierre Bloque 5B-3, Fase 2B-1 — Puente Seguro DocuCore–RutaDoc (`sigd_lab`, rama `B_GERIC`)

- **Corrección UX puntual (`Cambios sin guardar`):**
  - En [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx), se unificaron la hidratación, la línea base de creación, `snapshotActual` (`useMemo` con `datosResolucionPayload` incluido) y la actualización post-guardado mediante `construirSnapshotFormulario` + `normalizarDatosResolucionSnapshot` + `ordenarJsonCanonico`, evitando falsos positivos por ordenamiento JSONB o campos derivados; además se protegió la recarga en curso contra descarte de ediciones locales y se reiniciaron referencias al cambiar de documento (`id`).
- **Puente Seguro y Prevalidación de Firma (Solo Consulta, sin mutación RutaDoc/firmas):**
  - [resolucionesInstitucionales.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionesInstitucionales.types.ts), [resolucionesInstitucionales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionesInstitucionales.service.ts) (`evaluarPrevalidacionFirmaResolucion`), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts) (incluye limpieza de `revisado_por`/`revisado_en` al editar versión y registro en `documento_interno_actuacion_vinculo` al asociar expediente), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts) y [motorDocumental.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.router.ts) (`GET /api/v1/documentos/institucionales/:id/resolucion/preparacion-firma`).
  - Evalúa unicidad sin crear registros en `sigd_doc.resolucion`, las 10 condiciones obligatorias de elegibilidad, diferenciando `PREPARACION_DOCUMENTAL_COMPLETA` de `FIRMA_OFICIAL_HABILITADA` (mantiene `apto_para_firma = false`), rechaza PDF provisional/SHA-256 o firma `SOLO_LABORATORIO` como firma oficial y prioriza rol `DIRECTOR` sobre asignaciones de auditoría en `DIR`.
- **Interfaz de solo lectura:**
  - [PanelResolucionInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelResolucionInstitucional.tsx), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts) y [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/motorDocumental.service.ts) incorporan la sección **Preparación para firma y resolución del expediente**, sin habilitar botones de firma, emisión, resolución o notificación.
- **Sin cambios al circuito heredado ni migraciones adicionales:**
  - No se modificaron `enviarAFirmaExpediente`, `resolverExpedienteConFirma`, `dnieFirma.service.ts`, `sigd_doc.resolucion` ni las 35 resoluciones históricas de `sigd_prueba`; no se requirió migración M74.
- **Verificación tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run typecheck` (`0`), `npm --prefix backend run build` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarias backend (`19/19` archivos, `274/274` tests, incluido [bloque5b3-fase2b1-puente.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5b3-fase2b1-puente.spec.ts) `2/2`) y frontend (`5/5` archivos, `8/8` tests, incluido [Bloque5b3Fase2b1Puente.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque5b3Fase2b1Puente.test.tsx) `2/2`).
  - E2E aisladas limpias tras `lab:init`: [bloque5b3-fase2b1-puente.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b3-fase2b1-puente.isolated.test.ts) (**`5/5 PASS`**), [bloque5b3-resoluciones-fase2a.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b3-resoluciones-fase2a.isolated.test.ts) (**`9/9 PASS`**), [bloque5b1-oficios.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b1-oficios.isolated.test.ts) (**`6/6 PASS`**) y [bloque1-enrutamiento-rutadoc.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque1-enrutamiento-rutadoc.isolated.test.ts) (**`7/7 PASS`**).
  - Navegador en `http://localhost:5174` (`1366x900` y `390x844`, `secretario_lab` y `director_lab` sobre `EXP-2026-000004`, `RES-TRZ-2026-1062C5BD`, `v1 -> v4`): UX de `Cambios sin guardar` corregida, transición visual `BLOQUEADA -> PREPARACION_DOCUMENTAL_COMPLETA -> BLOQUEADA`, móvil sin desbordamiento (`375px <= 390px`), `0` errores JS/HTTP `>= 400`. `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `3001`/`5174` libres y `0` tareas en segundo plano. **Fase 2B-2 NO iniciada.**

---

### 75. Cierre Bloque 5B-3, Fase 2B-2A — Verificación de Evidencia de Firma DocuCore–RutaDoc (`sigd_lab`, rama `B_GERIC`)

- **Fase 1 (Verificación puntual en DIR — solo lectura):**
  - Comprobado en `sigd_lab` (`sigd_org.usuario_rol` + `asignacion_personal` sobre área `DIR`) que `director_lab` figura con rol `DIRECTOR` / cargo `[LABORATORIO] Director General`, mientras `auditor_lab` (`ADMINISTRADOR` / `[LABORATORIO] Auditor Institucional (Solo Lectura)`) queda excluido de autoridad firmante y la mera pertenencia a `DIR` no otorga facultad de firma. Confirmado `apto_para_firma = false` en `GET /:id/resolucion/preparacion-firma`.
- **Servicio verificador de evidencia de solo lectura (sin mutación ni migración SQL):**
  - [resolucionesInstitucionales.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionesInstitucionales.types.ts): define `ClasificacionEvidenciaFirmaRes` (`SIN_EVIDENCIA`, `EVIDENCIA_LABORATORIO`, `EVIDENCIA_INCOMPLETA`, `VERIFICACION_NO_DISPONIBLE`, `EVIDENCIA_RECHAZADA`, `EVIDENCIA_CRIPTOGRAFICA_VERIFICADA`) y `EvidenciaFirmaResolucionDto`.
  - [verificadorEvidenciaFirmaRes.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/verificadorEvidenciaFirmaRes.service.ts): reutiliza `ResolucionesInstitucionalesService`, `MemorandoStorageService`, `PadesVerifierService`, `VerificadorRevocacionCertificado` (`VerificadorRevocacionPorDefecto` fail-closed en entorno `'production'`) y `evaluarPoliticaDocumentalUnidad`. Rechaza firmas de otro documento, hash/CVD distinto, versiones editadas posteriormente, reutilización de `firma_digital_documento`, certificados revocados/expirados/autofirmados, firmas `SOLO_LABORATORIO`, y firmantes auditores/administradores sin rol `DIRECTOR`; mantiene invariablemente `habilitada_firma_oficial = false` y `autoriza_resolver_expediente = false`.
  - Integrado en [resolucionesInstitucionales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionesInstitucionales.service.ts), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts) y `GET /api/v1/documentos/institucionales/:id/resolucion/evidencia-firma` en [motorDocumental.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.router.ts).
- **Frontend UI (diagnóstico de solo lectura dentro de Preparación para firma):**
  - [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/motorDocumental.service.ts) (`useEvidenciaFirmaResolucion`) y [PanelResolucionInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelResolucionInstitucional.tsx) (`panel-evidencia-firma-diagnostico`, manteniendo botones `Firmar Digitalmente (Bloqueado)` y `Emitir Oficialmente (Bloqueado)` con `disabled=true`).
- **Verificación ejecutada tras la última edición de código (`sigd_lab`, sin mutaciones al circuito heredado ni `sigd_prueba`):**
  - `npm --prefix backend run typecheck` (`0`), `npm --prefix backend run build` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarias backend (`3/3` archivos de Bloque 5B-3, `14/14` tests, incluido [bloque5b3-fase2b2a-evidencia-firma.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5b3-fase2b2a-evidencia-firma.spec.ts) `9/9`) y frontend ([Bloque5b3Fase2b2aEvidencia.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque5b3Fase2b2aEvidencia.test.tsx) `2/2` y [Bloque5b3Fase2b1Puente.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque5b3Fase2b1Puente.test.tsx) `2/2`).
  - E2E aisladas limpias en `sigd_lab` tras `lab:init`: [bloque5b3-fase2b2a-evidencia-firma.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b3-fase2b2a-evidencia-firma.isolated.test.ts) (**`7/7 PASS`**), [bloque5b3-fase2b1-puente.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b3-fase2b1-puente.isolated.test.ts) (**`5/5 PASS`**) y [bloque5b3-resoluciones-fase2a.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque5b3-resoluciones-fase2a.isolated.test.ts) (**`9/9 PASS`**).
  - Navegador (`http://localhost:5174`, `1366x900` y `390x844`, `secretario_lab` sobre `RES-TRZ-2026-F6850FCC`): `SIN_EVIDENCIA`, `Cripto: NO_ACREDITADA`, `Uso oficial: NO_APTA · Resolver Exp.: NO`, `DIR / Director General`, botones deshabilitados, móvil sin desbordamiento horizontal, `GET .../preparacion-firma` y `GET .../evidencia-firma` HTTP `200`, `0` errores JS/HTTP. `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `3001`/`5174` libres y `0` tareas en segundo plano. **Fase 2B-2B NO iniciada.**

---

### 76. Cierre Bloque 6A-1 — Sustento Documental de Atención en RutaDoc (`sigd_lab`, rama `B_GERIC`, `p4-fila-06`)

- **Alcance y Regla DNIe:** Implementación exclusiva en rama `B_GERIC` sobre `sigd_lab`, sin detectar/instalar lector DNIe, sin PC/SC, sin modificar `dnieFirma.service.ts` y sin habilitar firma ni emisión oficial ni resolución final.
- **Migración aditiva M74 (exclusiva `sigd_lab`, con rollback):**
  - [74_sigd_lab_informe_tecnico_sustento.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/74_sigd_lab_informe_tecnico_sustento.sql) y [74_sigd_lab_informe_tecnico_sustento.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/74_sigd_lab_informe_tecnico_sustento.rollback.sql), registrada en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts) (`aplicadas=1, previas=12`).
  - Crea `sigd_doc.informe_tecnico_detalle` e historial WORM inmutable `sigd_doc.informe_tecnico_historial` (`tr_proteger_informe_hist_worm`), e inserta políticas `REVISAR` para `INF` en `SEC_ACAD`, `SDA` y `DIR` (`roles_permitidos` `jsonb`).
- **Backend DocuCore + RutaDoc (`INF` / `INFORME_A4_V1` + `ATENDER` + `ATENCION_TECNICA_RUTADOC_PENDIENTE`):**
  - [informesTecnicos.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/informesTecnicos.types.ts), [informesTecnicos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/informesTecnicos.service.ts) y [informePdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/informePdf.helper.ts): estructura `INF` (`antecedentes`, `documentos_evaluados`, `analisis_tecnico`, `observaciones_tecnicas`, `conclusiones`, `recomendaciones`, `referencias_anexos`, `limitacion_datos_academicos` sin inventar notas/créditos/actas), ciclo `BORRADOR -> PENDIENTE_REVISION -> OBSERVADA / REVISION_CONFORME` con segregación de funciones (SoD), historial WORM, bloqueo estricto de `AUDITOR_INSTITUCIONAL`/`CIUDADANO` y PDF A4 `SIN VALIDEZ OFICIAL — LABORATORIO`.
  - [politicasDocumentales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/politicasDocumentales.service.ts), [memorandos.auth.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.auth.ts), [memorandos.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.types.ts), [memorandoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoPdf.service.ts) y [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts): lectura/listado cruzado para unidad revisora asignada en `INF` y compatibilidad de borradores/PDF.
  - [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts), [motorDocumental.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.router.ts), [atenderExpediente.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/dto/atenderExpediente.dto.ts), [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts) y [resolucionesInstitucionales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionesInstitucionales.service.ts): `ATENDER` valida `documento_interno_id` (rechaza `INF` en `BORRADOR` / sin `REVISION_CONFORME`, de otro expediente o de otra unidad), registra vínculo `'ATENDER'` en `sigd_doc.documento_interno_actuacion_vinculo`, guarda o revisar un `INF` nunca genera movimiento automático de atención, y `ATENCION_TECNICA_RUTADOC_PENDIENTE` evalúa `evaluarSustentoAtencionExpediente` manteniendo bloqueadas integración académica y firma DNIe.
- **Frontend:**
  - [PanelInformeTecnico.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelInformeTecnico.tsx) (consultando por separado capacidades de emisor `areaEmisoraId` y revisor `unidad_revision_area_id`), [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx), [AtencionModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/AtencionModal.tsx) (rechaza borradores sin conformidad de revisión y elimina check PDF simulado en atención técnica intermedia), [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx) (`panel-sustento-atencion-tecnica` + metadatos de versión/autor/revisión), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts), [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/motorDocumental.service.ts), [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/types/expedienteActions.ts) y [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/api/expedienteActions.ts).
- **Verificación tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run build` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarias: [bloque6a1-sustento-atencion-inf.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque6a1-sustento-atencion-inf.spec.ts) (`5/5 PASS`) y [Bloque6a1SustentoAtencionInf.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a1SustentoAtencionInf.test.tsx) (`3/3 PASS`).
  - E2E aisladas en `sigd_lab`: [bloque6a1-sustento-atencion-inf.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a1-sustento-atencion-inf.isolated.test.ts) (**`15/15 PASS`**); regresiones ejecutadas (`7/7` Fase 2B-2A, `5/5` Fase 2B-1, `9/9` Fase 2A y `6/6` Bloque 5B-1).
  - Navegador aislado (`http://localhost:5175` -> backend `:3002` en `sigd_lab`, `1366x900` y `390x844` con `secretario_lab` sobre `EXP-2026-000002` e `INF-TRZ-2026-BC47853C`): login, `panel-sustento-atencion-tecnica`, `AtencionModal`, guardado estructurado `INF v1`, PDF preview A4 (`200 OK`), envío a revisión (`PENDIENTE_REVISION`, historial WORM `2`, SoD activo, DNIe bloqueado), `0` overflow horizontal en móvil y `0` errores de consola/red (`0` llamadas a `3000`/`3001`). `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos temporales `3002`/`5175` detenidos y `0` tareas activas. **Bloque 6A-2 y fases DNIe NO iniciados.**

---

### 77. Cierre Bloque 6A-2 — Derivaciones con Sustento Documental (`sigd_lab`, rama `B_GERIC`, `p4-fila-06`)

- **Alcance y Regla DNIe:** Implementación exclusiva en `B_GERIC` sobre `sigd_lab`, sin migración adicional (M74 y M61 `sigd_doc.documento_interno_actuacion_vinculo` ya cubren FK, unicidad idempotente, par movimiento/fecha, SHA-256 y trigger WORM), y sin tocar lector DNIe ni `dnieFirma.service.ts` ni firma/emisión oficial.
- **Brechas cerradas e implementación:**
  - [derivarExpediente.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/dto/derivarExpediente.dto.ts): agrega campos opcionales `version_documental_esperada` y `sha256_documento_esperado` para impedir sustento con versión o huella desactualizada.
  - [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts) (`validarSustentoDocumentalParaActuacion`): valida operatividad (`es_operativo`, `admite_expediente`), habilitación explícita de tipo en `sigd_doc.regla_actuacion_documental_rutadoc` para `DERIVAR` (`MEM`, `INF`, `PROV`), correspondencia de expediente y unidad emisora, existencia de SHA-256, coincidencia de versión y hash esperados (`CONFLICTO_VERSION_DOCUMENTO_SUSTENTO`, `CONFLICTO_INTEGRIDAD_DOCUMENTO_SUSTENTO`), y estado concluido (`EMITIDO`/`FIRMADO`, o `INF` con `REVISION_CONFORME` SoD en `sigd_lab`, rechazando borradores sin revisión).
  - [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts) y [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts): añade `consultarReintentoIdempotenteDerivacion` (validando `expediente_id`, operador, destino, `proveido`, `documento_interno_id` y versión antes de rechazar por cambio de custodia en reintentos), clave por copia en multi-destino y respuesta `200` con `documento_sustento` y `movimiento_ids`, conservando el bloqueo prematuro `SEC_ACAD -> DIR`.
  - [trazabilidad.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/trazabilidad.repository.ts): expone `documentoInternoVersion`, `documentoInternoSha256` y `documentoInternoAreaCodigo` sin alterar la compatibilidad con `sigd_prueba`.
  - Frontend: [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/types/expedienteActions.ts), [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/api/expedienteActions.ts), [rutadoc.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.dto.ts), [RutaDocTimeline.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocTimeline.tsx) (muestra versión, área emisora, estado y SHA-256 truncado) y [DerivacionModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/DerivacionModal.tsx) (`evaluarDocumentoParaDerivacion`, lista de habilitados/bloqueados con motivo explícito y tarjeta `resumen-sustento-derivacion`).
- **Verificación tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run build` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarias backend (`9/9`: [bloque6a2-derivaciones-sustento.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a2-derivaciones-sustento.spec.ts) `4/4` y [bloque6a1-sustento-atencion-inf.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque6a1-sustento-atencion-inf.spec.ts) `5/5`) y frontend (`18/18`: [Bloque6a2DerivacionesSustento.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a2DerivacionesSustento.test.tsx) `2/2`, [Bloque6a1SustentoAtencionInf.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a1SustentoAtencionInf.test.tsx) `3/3` y [AccionesModales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/AccionesModales.test.tsx) `13/13`).
  - E2E aisladas en `sigd_lab`: [bloque6a2-derivaciones-sustento.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a2-derivaciones-sustento.isolated.test.ts) (**`15/15 PASS`**), [bloque6a1-sustento-atencion-inf.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a1-sustento-atencion-inf.isolated.test.ts) (**`15/15 PASS`**) y [bloque1-enrutamiento-rutadoc.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque1-enrutamiento-rutadoc.isolated.test.ts) (**`7/7 PASS`**).
  - Navegador aislado (`http://localhost:5175` -> `:3002` en `sigd_lab`, Desktop `1366x900` y Mobile `390x844`): `secretario_lab` sobre `EXP-2026-000002` (`DerivacionModal` bloqueando `INF` `PENDIENTE_REVISION`, `CONST` y `RES` con motivos claros) y `subdirector_lab` sobre `EXP-2026-000015` (`RutaDocTimeline` mostrando `PROV v1 / Emisor: MP / SHA-256` e `INF v2 / Emisor: SEC_ACAD / SHA-256`, móvil sin desbordamiento horizontal `375px <= 390px`, `0` errores consola/HTTP). `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `3002`/`5175` detenidos y `0` tareas activas. **Bloque 6A-3 y fases DNIe NO iniciados.**

---

### 78. Cierre Bloque 6A-3 — Integridad de Trazabilidad y Reintentos RutaDoc (`sigd_lab`, rama `B_GERIC`, `p4-fila-06`)

- **Alcance y Regla DNIe:** Diagnóstico y corrección focalizada en `B_GERIC` sobre `sigd_lab`, sin migraciones nuevas, sin mutar tablas WORM ni datos históricos, y sin intervenir lector DNIe, PC/SC, `dnieFirma.service.ts` ni emisión oficial.
- **Defectos comprobados y corregidos:**
  1. **Coherencia estado histórico vs. actual (`EXP-2026-000015` `INF v2 BORRADOR`):**
     - `trazabilidad.repository.ts` consultaba `di.estado` (estado vivo actual) en lugar de `diav.estado_documento_al_vincular` (snapshot al vincular) y omitía el historial de revisión técnica y la versión actual; además `RutaDocTimeline.tsx` pintaba cualquier estado en verde (`bg-emerald-100`).
     - Se corrigió [trazabilidad.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/trazabilidad.types.ts), [trazabilidad.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/trazabilidad.repository.ts), [rutadoc.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.dto.ts) y [RutaDocTimeline.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocTimeline.tsx): se expone `documentoInternoEstadoHistorico` (desde `diav.estado_documento_al_vincular`, o `'NO DETERMINADO'` si falta evidencia — sin inventar), `documentoInternoEstadoActual`, `documentoInternoVersionActual`, `documentoInternoEstadoRevisionHistorico` (desde `sigd_doc.informe_tecnico_historial` hasta `en.fecha_hora`, o `'NO DETERMINADO'`) y `documentoInternoEstadoRevisionActual`, con fallback automático ante `42P01` para compatibilidad con `sigd_prueba`. La UI usa badges semánticos (ámbar para `BORRADOR`, esmeralda para `EMITIDO`/`REVISION_CONFORME`, pizarra para `NO DETERMINADO`) y muestra divergencias posteriores (`Versión actual: vN` / `Estado actual: ...`) por separado del snapshot al vincular.
  2. **Seguridad de reintentos idempotentes tras transferencia de custodia:**
     - `handlerDerivar` invocaba `consultarReintentoIdempotenteDerivacion` antes de validar rol operativo, autoatención, competencia TUPA, facultad vigente de derivación en el área de origen y pertenencia/encargatura vigente en esa unidad, y omitía verificar `sha256_documento_esperado`, `es_copia`, múltiples destinos (`:copia:idx`), `es_correccion`, `justificacion_desviacion`, `evento = 'DERIVACION'` y colisión de BigInt de 60 bits frente al UUID en `sigd_audit.evento_outbox`.
     - Se endureció [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts) y [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts) manteniendo intacta la recuperación `200 idempotente: true` para el operador legítimo tras perder custodia hacia el destino, bloqueando con `403` a actores sin rol/facultad/autoatención antes de consultar la clave y devolviendo `409 IDEMPOTENCY_CONFLICT` ante reutilización ajena o variación de carga.
- **Verificación tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run build` (`0`), `npm --prefix frontend run build` (`0`).
  - Unitarias backend: [bloque6a3-integridad-trazabilidad-reintentos.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a3-integridad-trazabilidad-reintentos.spec.ts) (**`4/4 PASS`**), más [bloque6a2-derivaciones-sustento.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a2-derivaciones-sustento.spec.ts) (`4/4 PASS`), [lecturas.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/lecturas.spec.ts) (`20/20 PASS`), [trazabilidad-compuesta.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/trazabilidad-compuesta.spec.ts) (`3/3 PASS`) y [permisos-capacidades-coherencia.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/permisos-capacidades-coherencia.spec.ts) (`4/4 PASS`).
  - Unitarias frontend: [Bloque6a3IntegridadTrazabilidad.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a3IntegridadTrazabilidad.test.tsx) (**`3/3 PASS`**) y [Bloque6a2DerivacionesSustento.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a2DerivacionesSustento.test.tsx) (**`2/2 PASS`**).
  - E2E aisladas `sigd_lab`: [bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts) (**`10/10 PASS`**), [bloque6a2-derivaciones-sustento.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a2-derivaciones-sustento.isolated.test.ts) (**`15/15 PASS`**) y [bloque6a1-sustento-atencion-inf.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a1-sustento-atencion-inf.isolated.test.ts) (**`15/15 PASS`**).
  - Navegador aislado (`http://localhost:5175` -> `:3002` en `sigd_lab`, `secretario_lab`, Desktop `1366x900` y Mobile `390x844`): verificado en `EXP-2026-000015` (`v2`, `Al vincular: BORRADOR` ámbar, `Revisión: REVISION_CONFORME`) y `EXP-2026-000022` (`v1`, `Al vincular: BORRADOR`, `Revisión: REVISION_CONFORME` separados de `Versión actual: v2` y `Estado actual: BORRADOR · BORRADOR`, `0` errores JS, `0` desbordamiento móvil). `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `3002`/`5175` liberados y `0` tareas activas. **DNIe pendiente sin intervenir.**

---

### 79. Cierre Bloque 6A-4 — Observaciones y Devoluciones Internas en RutaDoc (`sigd_lab`, rama `B_GERIC`, `p4-fila-06`)

- **Alcance y Regla DNIe:** Implementación exclusiva en `B_GERIC` sobre `sigd_lab` manteniendo intactos Flujo A (revisión de borradores `INF`/`MEM`/`RES`/`CONST`), Flujo C (subsanación ciudadana en `sigd_rut.expediente_observacion`), archivamiento/cierre y sin intervenir lector DNIe, PC/SC, `dnieFirma.service.ts` ni emisión oficial.
- **Fase 1 (Regresión previa en `workflow-derivaciones-5g.spec.ts`):**
  - Los 4 fallos previos (`PM-5G-14`, `PM-5G-21`, `PM-5G-22`, `PM-5G-27`) provenían exclusivamente de mocks desactualizados frente a las firmas actuales de `derivaciones.service.ts` (faltaban `expediente_id`/`usuario_operador_id`/`evento` e `existeDerivacionConCopias`/outbox, `verificarTablasM61` y `consultarContextoExpediente`). Se actualizaron los mocks en [workflow-derivaciones-5g.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/workflow-derivaciones-5g.spec.ts) y se resguardó la lectura auxiliar con `try/catch` en [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts) sin relajar aserciones (**29/29 PASS**).
- **Migración M75 (`sigd_lab` únicamente, reversible):**
  - [75_sigd_lab_observaciones_devoluciones_internas.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/75_sigd_lab_observaciones_devoluciones_internas.sql) y [75_sigd_lab_observaciones_devoluciones_internas.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/75_sigd_lab_observaciones_devoluciones_internas.rollback.sql) registrados en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts).
  - Crea `sigd_rut.observacion_interna_expediente` (`fecha_limite` nullable/NULL sin plazos inventados) y tabla append-only WORM `sigd_rut.observacion_interna_respuesta` con trigger `tr_proteger_obs_interna_resp_worm` (`BEFORE UPDATE OR DELETE`) e índices FK.
- **Implementación Backend y Frontend:**
  - [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts): amplía `validarSustentoDocumentalParaActuacion` (`OBSERVAR_INTERNA`, `DEVOLVER_INTERNA`, `RESPONDER_OBSERVACION_INTERNA`) y `registrarVinculoMovimientoActuacion` (`'OBSERVAR'`), exigiendo documento consolidado (`EMITIDO`/`FIRMADO` o `INF` `REVISION_CONFORME`) y rechazando borradores.
  - [casilla.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/casilla.router.ts): excluye `OBSERVACION_INTERNA_EXPEDIENTE`, `DEVOLUCION_INTERNA_EXPEDIENTE`, `RESPUESTA_OBSERVACION_INTERNA`, `VERIFICACION_OBSERVACION_INTERNA` y `REQUERIMIENTO_INTERNO%` de las consultas ciudadanas (`/casilla/notificaciones`, `/casilla/notificaciones/:id`, `/casilla/estadisticas`).
  - [observacionInterna.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/dto/observacionInterna.dto.ts) y [observacionesInternas.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/observacionesInternas.service.ts): implementan `evaluarRutasDevolucionPermitidas` (prohíbe saltar unidades intermedias o devolver directo a `MP` salvo envío inmediato desde `MP`), `depositarNotificacionCasilleroInterno` en cuentas institucionales del área destino, `listarObservacionesInternasExpediente`, `registrarObservacionInterna`, `consultarReintentoIdempotenteDevolucion`, `devolverExpedienteControlado` (reutilizando `movimiento_tramite` `DERIVACION -> DERIVADO` con `datos.es_devolucion_interna = true`), `responderObservacionInterna` (exige recepción previa tras devolución y deja estado `RESPONDIDA_PENDIENTE_VERIFICACION` sin aprobación automática) y `verificarObservacionInterna` (exclusivo del área observadora, aplicando SoD frente al autor de la respuesta).
  - [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts) y [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts): añaden `verificarObservacionesInternasPendientes`, capacidades `observarInterna`/`devolver`, bloqueo `OBSERVACION_INTERNA_PENDIENTE` en `enviarAFirma`/`resolver` y rutas `GET/POST /:id/observaciones-internas`, `POST /:id/devolver` (con reintento idempotente post-custodia), `POST /:id/observaciones-internas/:obsId/responder`, `POST /:id/observaciones-internas/:obsId/verificar` y `PATCH /:id/notificaciones-internas/:notifId/leida`.
  - Frontend: [observacionesInternas.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/observacionesInternas.service.ts), [ObservacionDevolucionInternaPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ObservacionDevolucionInternaPanel.tsx), [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx), [rutadoc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.service.ts) y [RutaDocTimeline.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocTimeline.tsx) (badge `Devolución interna controlada`).
- **Verificación tras la última edición (`sigd_lab`):**
  - `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`, exit `0`).
  - Unitarias backend (**`46/46 PASS`** en 5 archivos): [bloque6a4-observaciones-devoluciones.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a4-observaciones-devoluciones.spec.ts) (`5/5`), [workflow-derivaciones-5g.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/workflow-derivaciones-5g.spec.ts) (`29/29`), [bloque6a3-integridad-trazabilidad-reintentos.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a3-integridad-trazabilidad-reintentos.spec.ts) (`4/4`), [bloque6a2-derivaciones-sustento.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a2-derivaciones-sustento.spec.ts) (`4/4`) y [permisos-capacidades-coherencia.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/permisos-capacidades-coherencia.spec.ts) (`4/4`).
  - Unitarias frontend (**`20/20 PASS`** en 4 archivos): [Bloque6a4ObservacionesDevoluciones.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a4ObservacionesDevoluciones.test.tsx) (`2/2`), [Bloque6a3IntegridadTrazabilidad.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a3IntegridadTrazabilidad.test.tsx) (`3/3`), [Bloque6a2DerivacionesSustento.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a2DerivacionesSustento.test.tsx) (`2/2`) y [AccionesModales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/AccionesModales.test.tsx) (`13/13`).
  - E2E aisladas `sigd_lab`: [bloque6a4-observaciones-devoluciones.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a4-observaciones-devoluciones.isolated.test.ts) (**`8/8 OK`**, `EXP-2026-000025`), [bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts) (**`10/10 OK`**) y [bloque6a2-derivaciones-sustento.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a2-derivaciones-sustento.isolated.test.ts) (**`15/15 aprobados`**, tras secuenciar la petición `v1` antes de `v2`).
  - Navegador aislado (`http://localhost:5176` -> `:3002` en `sigd_lab`, `secretario_lab` sobre `EXP-2026-000025`, Desktop `1366x900` y Mobile `390x844`): panel `Observaciones y Devoluciones Internas entre Unidades`, estado `VERIFICADA_CONFORME`, `Con devolución controlada`, `Casillero Interno`, bloqueo por custodia en `SDA`, y `RutaDocTimeline` con insignia `Devolución interna controlada`, `0` errores JS/HTTP y `0` desbordamiento horizontal. `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `:3002`/`:5176` cerrados y `0` tareas en segundo plano. **DNIe pendiente sin intervenir.**

---

### 80. Cierre Bloque 6A-5 / Prerrequisito de Seguridad — Compuertas Fail-Closed y Aislamiento de Casillero (`sigd_lab`, rama `B_GERIC`)

- **Alcance y Regla DNIe:** Corrección exclusiva de los 3 defectos detectados en la Fase 1 de reconciliación del Bloque 6A-5, sin implementar archivamiento/cierre (Fase 2), sin modificar `sigd_prueba`, sin commits y sin tocar lector DNIe ni `dnieFirma.service.ts`.
- **Correcciones implementadas:**
  1. **Fail-closed en observaciones internas ([derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts), [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts)):** `verificarObservacionesInternasPendientes` ejecuta una sola lectura en el camino normal y ya nunca transforma errores de infraestructura (timeout, conexión, permisos, SQL, `25P02`) o resultados inválidos en `{ pendientes: 0 }`: propaga `AppError(503, 'VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE')`. Ante `42P01`, solo mantiene compatibilidad legada (`{ pendientes: 0 }`) cuando no está en `sigd_lab` y `public.sigd_migraciones` no registra M75 (p. ej. `sigd_prueba`), ejecutándose sobre `pool` en `handlerEnviarAFirma` y `handlerResolver` para no abortar transacciones heredadas; en `sigd_lab` o si M75 está registrada, `42P01` falla cerrado (`503`). En `evaluarCapacidadesExpediente`, cualquier fallo bloquea `enviarAFirma` y `resolver` (`habilitado: false`, `VERIFICACION_OBSERVACIONES_INTERNAS_NO_DISPONIBLE`).
  2. **Endurecimiento de idempotencia y copias ([derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts), [observacionesInternas.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/observacionesInternas.service.ts)):** eliminados el `catch` de `resOutbox`, el `.catch` de `resCopias`, el `try/catch` que retornaba `false` en `existeDerivacionConCopias` y el `.catch` de `evento_outbox` en `consultarReintentoIdempotenteDevolucion`; toda falla de infraestructura lanza `AppError(503, 'VERIFICACION_IDEMPOTENCIA_NO_DISPONIBLE')`.
  3. **Aislamiento de las 5 rutas directas de Casillero ([cedulaAcuse.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/cedulaAcuse.service.ts), [casilla.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/casilla.router.ts)):** exportada `CLAUSULA_EXCLUIR_NOTIFICACIONES_INTERNAS_CASILLA` y aplicada en `PATCH /casilla/notificaciones/:id/lectura`, `POST /casilla/notificaciones/:id/acuse` (`SELECT` y `UPDATE`), `GET /casilla/notificaciones/:id/documento/descargar`, `POST /casilla/notificaciones/:id/descarga` y `GET /casilla/notificaciones/:id/acuse/descargar` (vía `asegurarCedulaAcusePersistida`), devolviendo `404` genérico sin revelar existencia ni mutar registros internos incluso ante cuentas con doble perfil.
- **Verificación tras la última edición (`sigd_lab`):**
  - Builds: `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`, exit `0`, `5.31s`).
  - Unitarias backend (**`77/77 PASS`** en 7 archivos): [bloque6a5-prerrequisito-seguridad.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-prerrequisito-seguridad.spec.ts) (`7/7`), [bloque6a4-observaciones-devoluciones.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a4-observaciones-devoluciones.spec.ts) (`5/5`), [workflow-derivaciones-5g.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/workflow-derivaciones-5g.spec.ts) (`29/29`), [bloque6a3-integridad-trazabilidad-reintentos.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a3-integridad-trazabilidad-reintentos.spec.ts) (`4/4`), [bloque6a2-derivaciones-sustento.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a2-derivaciones-sustento.spec.ts) (`4/4`), [permisos-capacidades-coherencia.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/permisos-capacidades-coherencia.spec.ts) (`4/4`) y [consolidacion-autorizacion-sigd.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/core/auth/consolidacion-autorizacion-sigd.spec.ts) (`24/24`).
  - E2E aisladas `sigd_lab`: [bloque6a5-prerrequisito-seguridad.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-prerrequisito-seguridad.isolated.test.ts) (**`4/4 OK`**), [bloque6a4-observaciones-devoluciones.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a4-observaciones-devoluciones.isolated.test.ts) (**`8/8 OK`**, `EXP-2026-000029`), [bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts) (**`10/10 OK`**) y [bloque6a2-derivaciones-sustento.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a2-derivaciones-sustento.isolated.test.ts) (**`15/15 aprobados`**).
  - `sigd_prueba` intacta (`428|35|1|185|321|60`), `0` tareas en segundo plano, puertos temporales libres. **Bloque 6A-5 Fase 2 y DNIe pendientes sin iniciar.**

---

### 81. Cierre Bloque 6A-5, Fase 2A — Prevalidación Segura de Archivamiento (`sigd_lab`, rama `B_GERIC`, `p4-fila-06`)

- **Alcance, Sin Migración y Regla DNIe:** Implementación exclusiva en `B_GERIC` reutilizando `sigd_lab` sin crear nueva migración (M76 no iniciada), sin nuevos estados FSM, sin crear otro motor de archivamiento, sin ejecutar archivamientos reales sobre el piloto y sin intervenir lector DNIe ni `dnieFirma.service.ts`.
- **Evaluador centralizado *fail-closed*:**
  - [prevalidacionArchivo.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/prevalidacionArchivo.service.ts): función de solo lectura `prevalidacionArchivo` con clasificación `CUMPLIDA`, `PENDIENTE`, `NO_VERIFICABLE` y `NO_APLICABLE` sobre las 13 condiciones (`EXPEDIENTE_EXISTENTE`, `ESTADO_RESUELTO`, `FACULTAD_ARCHIVAR`, `CUSTODIA_EFECTIVA`, `PROCEDIMIENTO_TUPA`, `WORKFLOW_COMPATIBLE_ARCHIVO`, `SIN_OBSERVACIONES_INTERNAS_PENDIENTES`, `SIN_SUBSANACIONES_CIUDADANAS_PENDIENTES`, `SIN_REQUERIMIENTOS_INTERNOS_BLOQUEANTES`, `EVIDENCIA_DECISION_RESOLUTIVA` y firma, `COMPATIBILIDAD_DOCUMENTAL`, `EVIDENCIA_NOTIFICACION_CANAL` e `INTEGRIDAD_REFERENCIAS_ARCHIVO`).
  - **Verificación de notificación por canal:** nunca asume `RESUELTO`, `resolucion.estado = 'NOTIFICADA'`, outbox `'PENDIENTE'` ni avisos internos (`CLAUSULA_EXCLUIR_NOTIFICACIONES_INTERNAS_CASILLA`) como entrega ciudadana; exige trazabilidad real de puesta a disposición/lectura/descarga/acuse en Casilla (`sigd_auth.notificacion_casilla` + `notificacion_trazabilidad_evento`), `ACEPTADO_SMTP` (`sigd_tra.entrega_registro_envio`) o `ENTREGADO` presencial (`sigd_tra.ticket_recojo_presencial`). Toda falla de consulta SQL o tabla esperada faltante en `sigd_lab` marca `NO_VERIFICABLE` y bloquea (`elegible = false`).
  - **Compatibilidad histórica:** reconoce resoluciones y firmas en `sigd_doc.resolucion` y `sigd_doc.firma_digital_documento` (`CIRCUITO_HEREDADO`) sin exigir DocuCore retroactivo ni inventar evidencia de notificación faltante.
- **Integración Backend y Frontend:**
  - [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts): exporta `verificarEncargaturaDespacho` y `tieneCustodiaEfectiva` (reutilizadas sin duplicación), agrega `prevalidacion` a `CapacidadAccionDto` y evalúa `prevalidacionArchivo` en `evaluarCapacidadesExpediente` para `archivar`.
  - [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts): integra `prevalidacionArchivo` dentro de la transacción de `handlerArchivar` (tras `bloquearExpedienteRutaDoc`, devolviendo `403`/`409`/`422`/`503`) y expone `GET /:id/prevalidacion-archivo`.
  - Frontend: [rutadoc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.service.ts), [ArchivadoModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ArchivadoModal.tsx) (checklist completo de condiciones, evidencia, bloqueo, acción pendiente y botón `Confirmar Archivado` deshabilitado ante bloqueo) y [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx) (banner `RESUELTO` con motivo real y botón `Revisar Prevalidación de Archivo`).
- **Verificación tras la última edición (`sigd_lab`):**
  - Builds: `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`, exit `0`).
  - Unitarias backend (**`80/80 PASS`** en 8 archivos): [bloque6a5-fase2a-prevalidacion-archivo.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2a-prevalidacion-archivo.spec.ts) (`3/3`, casos 1..15), [bloque6a5-prerrequisito-seguridad.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-prerrequisito-seguridad.spec.ts) (`7/7`), [bloque6a4-observaciones-devoluciones.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a4-observaciones-devoluciones.spec.ts) (`5/5`), [workflow-derivaciones-5g.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/workflow-derivaciones-5g.spec.ts) (`29/29`), [bloque6a3-integridad-trazabilidad-reintentos.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a3-integridad-trazabilidad-reintentos.spec.ts) (`4/4`), [bloque6a2-derivaciones-sustento.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a2-derivaciones-sustento.spec.ts) (`4/4`), [permisos-capacidades-coherencia.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/permisos-capacidades-coherencia.spec.ts) (`4/4`) y [consolidacion-autorizacion-sigd.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/core/auth/consolidacion-autorizacion-sigd.spec.ts) (`24/24`).
  - Unitarias frontend (**`28/28 PASS`** en 5 archivos): [Bloque6a5Fase2aPrevalidacionArchivo.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a5Fase2aPrevalidacionArchivo.test.tsx) (`2/2`), [ExpedienteDetallePermisosCoherencia.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/ExpedienteDetallePermisosCoherencia.test.tsx) (`7/7`), [Bloque6a4ObservacionesDevoluciones.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a4ObservacionesDevoluciones.test.tsx) (`2/2`), [TrazabilidadCustodiaBandejas.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/TrazabilidadCustodiaBandejas.test.tsx) (`4/4`) y [AccionesModales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/AccionesModales.test.tsx) (`13/13`).
  - E2E aisladas `sigd_lab`: [bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts) (**`5/5 OK`** con transacciones revertidas y `0` archivos ejecutados), [bloque6a5-prerrequisito-seguridad.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-prerrequisito-seguridad.isolated.test.ts) (**`4/4 OK`**), [bloque6a4-observaciones-devoluciones.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a4-observaciones-devoluciones.isolated.test.ts) (**`8/8 OK`**) y [bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a3-integridad-trazabilidad-reintentos.isolated.test.ts) (**`10/10 OK`**).
  - Navegador aislado (`http://localhost:5176` -> `:3002` en `sigd_lab`, `director_lab` sobre `EXP-2026-000018`, Desktop `1366x900` y Mobile `390x844`): banner `RESUELTO` con motivo real (`NOTIFICACION_NO_VERIFICABLE`), `ArchivadoModal` mostrando las 13 condiciones (`12 Cumplida`, `1 No verificable`), botón `Confirmar Archivado` deshabilitado, `0` errores JS/5xx y `0` desbordamiento horizontal. `sigd_prueba` intacta (`428|35|1|185|321|60`), puertos `:3002`/`:5176` cerrados y `0` tareas en segundo plano. **DNIe y archivamiento definitivo siguen pendientes sin iniciar.**

---

### 82. Cierre Bloque 6A-5, Fase 2B — Sustento Documental Opcional de Archivamiento (`sigd_lab`, rama `B_GERIC`, `p4-fila-06`)

- **Alcance, Regla DNIe y Compatibilidad:** Implementación exclusiva en `B_GERIC` sobre `sigd_lab` integrando sustento documental opcional (`documento_interno_id`, `version_documental_esperada`, `sha256_documento_esperado`) dentro de RutaDoc/DocuCore al archivar (`ARCHIVAR`), manteniendo intacta la prevalidación obligatoria de la Fase 2A (`NOTIFICACION_NO_VERIFICABLE` y demás bloqueos siguen mandando), preservando el archivamiento sin documento adicional y los circuitos históricos (`sigd_doc.resolucion` / `firma_digital_documento`), sin ejecutar cierres definitivos reales y sin intervenir el lector DNIe ni `dnieFirma.service.ts`.
- **Migración incremental reversible M76 (`sigd_lab` únicamente):**
  - [76_sigd_lab_regla_archivo_sustento.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/76_sigd_lab_regla_archivo_sustento.sql) y [76_sigd_lab_regla_archivo_sustento.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/76_sigd_lab_regla_archivo_sustento.rollback.sql) registrados en [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts).
  - Inserta sin bloqueo de tablas las reglas `OPCIONAL` (`exige_estado_minimo = 'EMITIDO'`) para `accion_rutadoc = 'ARCHIVAR'` sobre `PROV`, `MEM` e `INF` en `sigd_doc.regla_actuacion_documental_rutadoc`, manteniendo `0` reglas `ARCHIVAR` en `sigd_prueba`.
- **Implementación Backend y Frontend:**
  - [motorDocumental.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/motorDocumental.service.ts): amplía `validarSustentoDocumentalParaActuacion` y `registrarVinculoMovimientoActuacion` para `'ARCHIVAR'` (validando existencia, expediente vinculado, unidad emisora vs custodia vigente con bloqueo `CUSTODIA_NO_VERIFICABLE_PARA_ARCHIVO`, estado no anulado, tipo operativo habilitado con `TIPO_DOCUMENTO_NO_HABILITADO_ARCHIVO`, huella SHA-256, versión documental esperada y estado mínimo `EMITIDO` o provisional `INF` `REVISION_CONFORME` con SoD en `sigd_lab`, rechazando borradores puros).
  - [archivarExpediente.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/dto/archivarExpediente.dto.ts), [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts) y [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts): aceptan sustento documental opcional en `ArchivarExpedienteSchema`, conservan instantánea histórica en `sigd_rut.movimiento_tramite.datos` y devuelven `{ movimiento_id, fecha_hora }` desde `archivarExpediente` para registrar dentro de la misma transacción `BEGIN ... COMMIT` (con `ROLLBACK` atómico ante fallo) `prevalidacionArchivo` -> `validarSustentoDocumentalParaActuacion('ARCHIVAR')` -> `archivarExpediente` -> `registrarVinculoMovimientoActuacion('ARCHIVAR')`.
  - Frontend: [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/types/expedienteActions.ts), [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/api/expedienteActions.ts), [ArchivadoModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ArchivadoModal.tsx) y [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx) integran el selector opcional de documentos aptos/bloqueados en `ArchivadoModal`, envían `documento_interno_id`, `version_documental_esperada` y `sha256_documento_esperado` únicamente si el operador elige uno, y mantienen `Confirmar Archivado` deshabilitado cuando `prevalidacionArchivo` bloquea.
- **Verificación tras la última edición (`sigd_lab`):**
  - Builds: `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`, exit `0`).
  - Unitarias backend (**`61/61 PASS`** en 8 archivos): [bloque6a5-fase2b-sustento-archivo.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2b-sustento-archivo.spec.ts) (`4/4`, casos 1..15), [bloque6a5-fase2a-prevalidacion-archivo.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2a-prevalidacion-archivo.spec.ts) (`3/3`), [bloque6a5-prerrequisito-seguridad.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-prerrequisito-seguridad.spec.ts) (`7/7`), [bloque6a4-observaciones-devoluciones.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a4-observaciones-devoluciones.spec.ts) (`5/5`), [workflow-derivaciones-5g.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/workflow-derivaciones-5g.spec.ts) (`29/29`), [bloque6a3-integridad-trazabilidad-reintentos.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a3-integridad-trazabilidad-reintentos.spec.ts) (`4/4`), [bloque6a2-derivaciones-sustento.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a2-derivaciones-sustento.spec.ts) (`4/4`) y [bloque6a1-sustento-atencion-inf.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque6a1-sustento-atencion-inf.spec.ts) (`5/5`).
  - Unitarias frontend (**`12/12 PASS`** en 5 archivos): [Bloque6a5Fase2bSustentoArchivo.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a5Fase2bSustentoArchivo.test.tsx) (`3/3`), [Bloque6a5Fase2aPrevalidacionArchivo.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a5Fase2aPrevalidacionArchivo.test.tsx) (`2/2`), [Bloque6a4ObservacionesDevoluciones.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a4ObservacionesDevoluciones.test.tsx) (`2/2`), [Bloque6a3IntegridadTrazabilidad.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a3IntegridadTrazabilidad.test.tsx) (`3/3`) y [Bloque6a2DerivacionesSustento.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a2DerivacionesSustento.test.tsx) (`2/2`).
  - E2E aisladas `sigd_lab`: [bloque6a5-fase2b-sustento-archivo.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2b-sustento-archivo.isolated.test.ts) (**`8/8 OK`** en `ROLLBACK` sin archivar ni mutar registros) y [bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts) (**`5/5 OK`**).
  - Navegador aislado (`http://localhost:5176` -> `:3002` en `sigd_lab`, `director_lab` sobre `EXP-2026-000018`, Desktop `1366x900` y Mobile `390x844`): bloque `SUSTENTO DOCUMENTAL INSTITUCIONAL (OPCIONAL)` visible junto al panel bloqueado `NOTIFICACION_NO_VERIFICABLE` y botón `Confirmar Archivado` deshabilitado, `0` errores JS/5xx y `0` desbordamiento horizontal. `sigd_prueba` intacta (`428|35|1|185|321|60`), `sigd_lab` (`75|1|3|3|3`), puertos `:3002`/`:5176` cerrados y `0` tareas activas. **DNIe y cierre oficial siguen pendientes sin iniciar.**

---

### 83. Cierre Bloque 6A-5, Fase 2C-1 y Fase 2C-2 — Reconciliación del Contrato de Notificación y Validación de Acceso (`sigd_lab`, rama `B_GERIC`)

- **Causa técnica identificada (Fase 2C-1) y corregida (Fase 2C-2):**
  1. [despachador-notificaciones.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts#L315-L318) registra válidamente `('PUESTA_A_DISPOSICION', 'CASILLA', 'REGISTRADO')` en `sigd_auth.notificacion_trazabilidad_evento`, mientras [prevalidacionArchivo.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/prevalidacionArchivo.service.ts) exigía erróneamente `estado = 'EXITOSO'` para todos los eventos, desconociendo depósitos legítimos en Casilla.
  2. Asimismo, `EVIDENCIA_NOTIFICACION_CANAL` no validaba la accesibilidad efectiva al destinatario (`sigd_auth.cuenta_usuario` y `sigd_tra.solicitud_vinculacion_expediente`), ni mapeaba `'DIGITAL_EMAIL'` / `'RECOJO_PRESENCIAL'` ni filtraba `entrega_registro_envio` por `tipo_correo = 'RESULTADO_DISPONIBLE'`.
- **Nuevo contrato aplicado en [prevalidacionArchivo.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/prevalidacionArchivo.service.ts) (sin tocar despachadores ni datos históricos):**
  - `PUESTA_A_DISPOSICION` (`canal = 'CASILLA'`) admite `estado IN ('REGISTRADO', 'EXITOSO')`; `VISUALIZADA`, `ACUSE_GENERADO` y `ENLACE_DE_DESCARGA_GENERADO` conservan exigencia estricta de `estado = 'EXITOSO'`.
  - Para declarar `casillaVerificada = true`, además de traza/recepción válida y coincidencia exacta de expediente y persona (`solicitante_id`, excluyendo avisos internos), exige accesibilidad real verificable:
    - Si `notificacion_casilla.usuario_id` está asignado: cuenta en `sigd_auth.cuenta_usuario` activa (`activo = true`, `estado_cuenta = 'ACTIVA'`), ciudadana (`condicion_actor = 'EXTERNO'`, nunca cuenta `'INTERNO'`), perteneciente al solicitante (`id_persona = solicitante_id`) y con vínculo formal al expediente (`expediente.id_usuario_creador = usuario_id` o `solicitud_vinculacion_expediente.estado = 'APROBADA'`).
    - Si `usuario_id IS NULL`: requiere `cut` coincidente y al menos una `solicitud_vinculacion_expediente` `APROBADA` de ese `expediente_id` y `persona_id = solicitante_id` hacia una cuenta ciudadana activa (`EXTERNO`).
  - Trámites sin cuenta ciudadana conservan soporte por canal externo (`DIGITAL_EMAIL` / `EMAIL` con `RESULTADO_DISPONIBLE` `ACEPTADO_SMTP` sin implicar lectura, o `RECOJO_PRESENCIAL` / `PRESENCIAL` / `VENTANILLA` con ticket `ENTREGADO` y `fecha_entrega`).
- **Piloto `EXP-2026-000018`:** Permanece bloqueado (`elegible = false`, `NOTIFICACION_NO_VERIFICABLE`) con el mensaje preciso *"Depósito en Casilla registrado sin cuenta ciudadana vinculada ni acceso aprobado para el destinatario."*, coherente en `GET /prevalidacion-archivo`, `GET /resumen`, `POST /archivar` (`409`) y `ArchivadoModal` (`Confirmar Archivado` deshabilitado).
- **Verificación tras la última edición (`sigd_lab`):**
  - Builds: `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`, exit `0`).
  - Unitarias backend (**`66/66 PASS`** en 7 archivos): [bloque6a5-fase2c2-notificacion-acceso.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2c2-notificacion-acceso.spec.ts) (`3/3`, casos 1..20), [bloque6a5-fase2b-sustento-archivo.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2b-sustento-archivo.spec.ts) (`4/4`), [bloque6a5-fase2a-prevalidacion-archivo.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2a-prevalidacion-archivo.spec.ts) (`3/3`), [bloque6a5-prerrequisito-seguridad.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-prerrequisito-seguridad.spec.ts) (`7/7`), [entrega-segura-resultado.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/entrega-segura-resultado.spec.ts) (`5/5`), [fase5j-casillero-notificaciones.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/fase5j-casillero-notificaciones.spec.ts) (`32/32`) y [seguridad-identidad-expediente-casilla.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/seguridad-identidad-expediente-casilla.spec.ts) (`12/12`).
  - Unitarias frontend (**`5/5 PASS`** en 2 archivos): [Bloque6a5Fase2bSustentoArchivo.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a5Fase2bSustentoArchivo.test.tsx) (`3/3`) y [Bloque6a5Fase2aPrevalidacionArchivo.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a5Fase2aPrevalidacionArchivo.test.tsx) (`2/2`).
  - E2E aisladas `sigd_lab`: [bloque6a5-fase2c2-notificacion-acceso.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2c2-notificacion-acceso.isolated.test.ts) (**`6/6 OK`**), [bloque6a5-fase2b-sustento-archivo.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2b-sustento-archivo.isolated.test.ts) (**`8/8 OK`**) y [bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts) (**`5/5 OK`**), todas revertidas sin mutar datos ni generar notificaciones/archivamientos.
  - Navegador aislado (`http://localhost:5176` -> `:3002` en `sigd_lab`, `director_lab` sobre `EXP-2026-000018`, Desktop `1366x900`): banner `RESUELTO` y `ArchivadoModal` (13 condiciones: `12 Cumplida`, `1 No verificable`) muestran el bloqueo idéntico y `Confirmar Archivado` deshabilitado; `0` errores de consola/`pageerror`/`5xx`. `sigd_prueba` intacta (`428|35|1|185|321|60`), `sigd_lab` (`75|1|3|3|3`), puertos `:3002`/`:5176` liberados y `0` tareas en segundo plano. **DNIe y archivamiento definitivo siguen pendientes.**

## 84. Continuidad: Canal de Entrega para Ciudadanos sin Cuenta (`B_GERIC`, `sigd_lab`)
- **Diagnóstico real observado (sin asumir lógica ni crear sistemas paralelos):**
  - [mesaPartesDigital.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/mesaPartesDigital.service.ts) y [entregaExterna.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts) ya integraban `expediente_entrega_configuracion` (`DIGITAL_EMAIL` con OTP, `RECOJO_PRESENCIAL` sin cuenta ni correo obligatorio y `CASILLA_CUENTA` solo con cuenta), pero existían **4 brechas reales**:
    1. [MesaPartesDigitalPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx): aunque el campo correo se anunciaba como opcional bajo `RECOJO_PRESENCIAL` y [tramites.schemas.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.schemas.ts) lo permitía vacío, la validación de Paso 1 (`if (!correo || !celular)`) bloqueaba el avance al Paso 2 cuando el ciudadano sin cuenta dejaba vacío el correo, y Paso 4/Resultado renderizaban cadena vacía.
    2. [ventanillaPresencial.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/ventanillaPresencial.service.ts), `ventanillaPresencialSchema` ([tramites.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.controller.ts)) y [VentanillaPresencialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/VentanillaPresencialPage.tsx): los trámites presenciales (`MESA_PRESENCIAL`, p. ej. `EXP-2026-000017..19`) no persistían fila en `sigd_tra.expediente_entrega_configuracion` (quedando `NO_DEFINIDA` en consulta pública, omitiendo generación de ticket al emitir y cayendo al fallback de Casilla en `prevalidacionArchivo`), además de marcar `#correo-input` como `required` en UI pese a ser opcional en esquema.
    3. [radicacionVirtual.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/radicacionVirtual.service.ts): `POST /tramites/radicacion-virtual` no persistía `CASILLA_CUENTA` en `expediente_entrega_configuracion`.
    4. [entregaExterna.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts) y `actualizarModalidadEntregaSchema` ([tramites.schemas.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.schemas.ts)): `registrarModalidadRadicacion` guardaba `''` en lugar de `NULL` cuando `correoDeclarado` venía vacío y no validaba sintaxis de correo antes de pedir OTP; `actualizarModalidadConAutorizacion` no permitía a expedientes históricos posteriormente vinculados (`solicitud_vinculacion_expediente = 'APROBADA'`) cambiar de modalidad a `CASILLA_CUENTA` con validación estricta de cuenta externa activa.
- **Correcciones aplicadas (reutilizando TramiCore y entrega externa sin migraciones BD ni cambios a `despachador-notificaciones.ts`):**
  - [entregaExterna.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts): normaliza `correo || null` en `correo_destino`, valida formato no vacío para `DIGITAL_EMAIL`, habilita cambio autorizado a `CASILLA_CUENTA` exclusivamente si el expediente está vinculado a una cuenta `EXTERNO`/`ACTIVA` coincidente con `solicitante_id` y revoca enlaces temporales previos al cambiar de modalidad.
  - [tramites.schemas.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.schemas.ts): incluye `'CASILLA_CUENTA'` en `actualizarModalidadEntregaSchema`.
  - [ventanillaPresencial.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/ventanillaPresencial.service.ts), [radicacionVirtual.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/radicacionVirtual.service.ts) y [tramites.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.controller.ts): registran `expediente_entrega_configuracion` dentro de la transacción antes de `COMMIT` (`RECOJO_PRESENCIAL` por defecto en Ventanilla salvo solicitud explícita válida, rechazando `CASILLA_CUENTA` sin cuenta ciudadana activa; `CASILLA_CUENTA` en `radicacion-virtual` autenticada).
  - [MesaPartesDigitalPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx) y [VentanillaPresencialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/VentanillaPresencialPage.tsx): permiten avanzar sin correo bajo `RECOJO_PRESENCIAL`, validan formato si se ingresa correo opcional, muestran `'No proporcionado (Recojo presencial)'` y modalidad en confirmación, y retiran `required` de `#correo-input` en Ventanilla indicando modalidad predeterminada presencial.
- **Verificación tras la última edición (`sigd_lab`):**
  - Builds: `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`, exit `0`).
  - Unitarias backend: suite TramiCore/RutaDoc en 9 archivos (**`90/90 PASS`**, incluyendo [canal-entrega-sin-cuenta.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/canal-entrega-sin-cuenta.spec.ts) `7/7`, [entrega-segura-resultado.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/entrega-segura-resultado.spec.ts) `5/5`, [fase2-mesa-partes-vinculacion.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/fase2-mesa-partes-vinculacion.spec.ts) `8/8`, [unificacion-mesa-ventanilla.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/unificacion-mesa-ventanilla.spec.ts) `12/12`, [ventanilla-integridad-identidad.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/ventanilla-integridad-identidad.spec.ts) `38/38`, [radicacion-auth.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/radicacion-auth.spec.ts) `11/11`, [radicacion-orden-pago.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/radicacion-orden-pago.spec.ts) `3/3`, [bloque6a5-fase2c2-notificacion-acceso.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2c2-notificacion-acceso.spec.ts) `3/3`, [bloque6a5-fase2a-prevalidacion-archivo.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a5-fase2a-prevalidacion-archivo.spec.ts) `3/3`) y suite Casilla/Seguridad en 4 archivos (**`56/56 PASS`**: [canal-entrega-sin-cuenta.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/canal-entrega-sin-cuenta.spec.ts), [entrega-segura-resultado.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/entrega-segura-resultado.spec.ts), [fase5j-casillero-notificaciones.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/fase5j-casillero-notificaciones.spec.ts) `32/32`, [seguridad-identidad-expediente-casilla.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/seguridad-identidad-expediente-casilla.spec.ts) `12/12`).
  - Frontend unitarias: [tramiteTupaCatalog.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/tests/m2/tramiteTupaCatalog.test.ts) (**`2/2 PASS`**).
  - E2E aisladas `sigd_lab`: [canal-entrega-sin-cuenta.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/canal-entrega-sin-cuenta.isolated.test.ts) (**`14/14 PASS`** con servidor SMTP loopback local sin envío de correos reales, `BEGIN ... SAVEPOINT ... ROLLBACK` y limpieza MinIO), además de regresión sin cambios en [bloque6a5-fase2c2-notificacion-acceso.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2c2-notificacion-acceso.isolated.test.ts) (**`6/6 OK`**) y [bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque6a5-fase2a-prevalidacion-archivo.isolated.test.ts) (**`5/5 OK`**).
  - Navegador aislado (`http://localhost:5176` -> `:3002` en `sigd_lab`, Desktop `1366x900`, solo lectura sin radicaciones persistentes): Paso 1 de `/mesa-partes` sin sesión oculta `Casilla Electrónica SIGD`, avanza sin correo bajo `Recojo presencial con ticket` y bloquea `Entrega digital por correo verificado` sin OTP; `/tramite/ventanilla-presencial` (`mesa_partes_lab`) muestra `#correo-input` opcional y modalidad presencial predeterminada (`0` errores de consola/`pageerror`/`5xx`).
  - Invariantes verificadas al cierre: rama `B_GERIC`, `sigd_prueba` intacta (`428|35|1|185|321|60|72`), `EXP-2026-000018` intacto y bloqueado (`NOTIFICACION_NO_VERIFICABLE`), puertos `:3002`/`:5176` cerrados (`PORTS_LEFT=0`) y `0` tareas en segundo plano. **DNIe y archivamiento definitivo siguen pendientes y fuera de alcance.**

## 85. Integración Académica, Fases A y B (`B_GERIC`, `sigd_lab`)
- **Fase A (Diagnóstico de solo lectura):**
  - Verificado en `sigd_lab` (`130` tablas) y `sigd_prueba` (`109` tablas): no existe esquema `sigd_acad` ni tablas/APIs de matrículas, notas, créditos, actas o situación académica; `sigd_org.programa_estudio` cuenta con `11` programas vigentes (`codigo_modular = NULL`); `sigd_auth.tipo_vinculo_institucional` define roles estudiantiles con `0` vínculos en ambas BD. Piloto `p4-fila-06` (`SEC_ACAD` responsable, `DIR` resolutivo) permanece en modo provisional `CERT_ESTUDIOS` / `CERTIFICADO_ESTUDIOS_A4_V1` (`aprobado_oficial = false`, `atencion_tecnica_completa_oficial = false`).
- **Fase B (Contrato seguro de consulta sin fuente externa ni migraciones):**
  - [academicRecordProvider.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/academicRecordProvider.ts): define puerto de solo lectura `IAcademicRecordProvider`, tipos conceptuales provisionales (`AcademicEstudianteSnapshot`, `AcademicProgramaPlanSnapshot`, `AcademicMatriculaPeriodoSnapshot`, `AcademicUnidadDidacticaNotaSnapshot`, `AcademicActaReferenciaSnapshot`, `AcademicRecordSnapshot`), proveedor por defecto `NullAcademicRecordProvider` (`status: 'NO_INTEGRADO'`, `esFuenteOficial: false`, sin red ni credenciales) y evaluador `consultarAcademicoFailClosed` que distingue los 7 estados (`NO_INTEGRADO`, `ESTUDIANTE_NO_ENCONTRADO`, `IDENTIDAD_INCOMPATIBLE`, `HISTORIAL_INCOMPLETO`, `DATOS_SIN_EVIDENCIA_SUFICIENTE`, `ERROR_CONSULTA`, `VERIFICABLE`), exige coincidencia exacta por número de documento (prohíbe semejanza de nombres) y convierte cualquier fallo o proveedor no acreditado en estado no aprobatorio.
  - [certificadoEstudios.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudios.service.ts) y [certificadoEstudios.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudios.router.ts): conectan `IAcademicRecordProvider` (`NullAcademicRecordProvider` por defecto) exclusivamente en `CertificadoEstudiosService`, exponen `estadoFuenteAcademica`/`fuenteAcademicaCodigo`/`fuenteAcademicaMensaje` en contexto, conservan `409 SISTEMA_ACADEMICO_NO_INTEGRADO` y `409 DATOS_ACADEMICOS_OFICIALES_FALTANTES`, prohíben autoatención y modificación manual de notas oficiales, mantienen `prepararSchema` (`.strict()`) limitado a `'NO_INTEGRADO' | 'DEMO_SINTETICA_LAB'` y conservan bloqueadas firma/emisión/entrega oficiales y `atencion_tecnica_completa_oficial = false` ([informesTecnicos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/informesTecnicos.service.ts)).
- **Verificación tras la última edición (`sigd_lab`):**
  - Builds: `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`, exit `0`).
  - Unitarias backend (**`16/16 PASS`** en 3 archivos): [integracion-academica-faseb.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/integracion-academica-faseb.spec.ts) (`7/7`), [bloque5a-certificado.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5a-certificado.spec.ts) (`4/4`) y [bloque6a1-sustento-atencion-inf.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque6a1-sustento-atencion-inf.spec.ts) (`5/5`).
  - Unitarias frontend: [Bloque5aCertificadoEstudiosPanel.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/Bloque5aCertificadoEstudiosPanel.test.tsx) (**`1/1 PASS`**).
  - E2E aislada en `sigd_lab` (`BEGIN ... SAVEPOINT ... ROLLBACK`): [integracion-academica-faseb.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/integracion-academica-faseb.isolated.test.ts) (**`10/10 PASS`**).
  - Invariantes verificadas: rama `B_GERIC`, `0` migraciones nuevas (`LAB_M70_EXPS=33|3|75`, `LAB_CERTS=0`), `sigd_prueba` intacta (`428|35|1|185|321|60|72`), `0` tareas en segundo plano y **sin intervención en DNIe**.

---

## 86. Cierre de Bloqueos E2E (`B_GERIC`, `sigd_lab`)

- **RutaDoc — Especialistas asignados en custodia cruzada:** [authorization.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/auth/authorization.service.ts), [rutadoc.actor-provider.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.actor-provider.ts), [rutadoc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.service.ts), [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts), [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts). Acceso nominal estrictamente validado en BD (`sigd_rut.expediente_asignacion`), limitado a `EXPEDIENTE_VER`, `EXPEDIENTE_LEER`, `EXPEDIENTE_ATENDER`, `EXPEDIENTE_CALIFICAR`; además se cerró fuga de lectura en modo estricto para `ADMINISTRADOR_SIGD` (`esSoloTecnicoSinAccesoExpedientes` + `codigoDenegacion === 'PODER_TECNICO_SIN_ACCESO_EXPEDIENTES'`) en `rutadoc.actor-provider.ts`.
- **Centro de Idiomas (`p1-fila-06`):** [flujoCertificado.fsm.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/flujoCertificado.fsm.ts), [flujoCertificado.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/flujoCertificado.service.ts), [mesaPartesDigital.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/mesaPartesDigital.service.ts), [ventanillaPresencial.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/ventanillaPresencial.service.ts), [CentroIdiomasFlujoPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/CentroIdiomasFlujoPanel.tsx) y [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx). Auto-inicialización vía `SAVEPOINT`, inicio controlado para `SECRETARIO` solo con custodia en `CI`/`SDA` y trámite `p1-fila-06`, reconciliación de historial desde RutaDoc, retorno automático de custodia `CI -> SDA` al emitir informe, generación de PDF demostrativo sin validez oficial + firma `LAB_SIMULADO_DEMO` manteniendo `sigla_documental_area.aprobado_oficial = false` y restricción estricta del Paso 6 en UI solo para `DIRECTOR` con custodia en `DIR`.
- **Trámites Interárea (`POST /api/v1/tramites/interarea`):** [tramites.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.controller.ts) y [flujosOperativosSuiza.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/flujosOperativosSuiza.service.ts). Regex UUID hexadecimal 8-4-4-4-12 compatible con M54, validación estricta en BD de existencia/vigencia de origen y destino, bloqueo BOLA `403 BOLA_VIOLATION_AREA_ORIGEN_AJENA` ante suplantación de área origen, y corrección de estado `'EN_TRAMITE'` en `sigd_tra.tramite` (cumpliendo `chk_tra_tramite_estado`).
- **Buscador CVD:** [cvdValidator.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/cvdValidator.ts) y [ValidadorPublicoCvdPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/validador/ValidadorPublicoCvdPage.tsx). Soporte sin deformación para `CVD-YYYY-RD-XXXXXX-XXXX`, `CVD-YYYY-XXXXXXXXXXXXXXXX` (con o sin guiones) y recibos (`R-IESTP-...`), preservando diferenciación estricta entre `FIRMA_LABORATORIO` y `FIRMA_DIGITAL_OFICIAL`.

---

## 87. Fase 1: Derivación Documental Inteligente (`B_GERIC`, `sigd_lab` — sin migraciones nuevas)

- **Alcance implementado (piloto `p4-fila-06`, Mesa de Partes `MP` → Secretaría Académica `SEC_ACAD`):**
  - **Helpers PDF A4 DocuCore:** [proveidoDerivacionPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/proveidoDerivacionPdf.helper.ts) (`PROVEIDO_A4_V1` con membrete `IESTP "SUIZA"`, CUT, TUPA, remitente/cargo/rol, destinatario, asunto/disposición, tabla de adjuntos y estado de recepción) y [acuseRecepcionPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/acuseRecepcionPdf.helper.ts) (sin simular firma PKI RENIEC).
  - **Servicio RutaDoc de Derivación Inteligente:** [derivacionInteligente.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivacionInteligente.service.ts). Resuelve identidad institucional real en BD (`asignacion_personal` / `responsabilidad_temporal` / `cargo` / `usuario_rol`), destinatario sugerido en destino, documentos vinculados, vista previa PDF sin consumir correlativos, emisión transaccional atómica de `PROV` con correlativo único solo al emitir (`fn_asignar_siguiente_correlativo_documental` -> `PROVEÍDO N.º XXXXXX-YYYY-IESTP-SUIZA/<SIGLA>`), entrega interna (`sigd_doc.entrega_documento_interno` + eventos WORM `EMISION_Y_ENVIO`/`PUESTA_A_DISPOSICION`), paquete congelado en `MemorandoStorageService` con compensación segura si falla el storage o `COMMIT`, acuse electrónico (`RECEPCION_CONFIRMADA` + `ACUSE_RECIBO` + `ExpedienteRecepcionadoConAcuse`) y auditoría obligatoria en `sigd_audit.bitacora_auditoria` (`INSERT`) cuando `AUDITOR_INSTITUCIONAL` consulta actuaciones.
  - **Endpoints y trazabilidad:** [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts), [derivaciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.service.ts), [derivarExpediente.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/dto/derivarExpediente.dto.ts), [trazabilidad.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/trazabilidad.types.ts), [trazabilidad.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/trazabilidad.repository.ts), [trazabilidad.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/trazabilidad.service.ts), [lecturas.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/lecturas.controller.ts), [rutadoc.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.router.ts). Prioriza snapshots JSONB históricos e impide exposición de proveídos/cargos internos al rol ciudadano (`CIUDADANO` / `ESTUDIANTE`).
  - **Frontend focalizado:** [derivacionInteligente.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/derivacionInteligente.service.ts), [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/types/expedienteActions.ts), [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/api/expedienteActions.ts), [rutadoc.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.dto.ts), [DerivacionModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/DerivacionModal.tsx), [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx), [RutaDocTimeline.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocTimeline.tsx).
- **Verificación ejecutada (solo unitarias con mocks + compilación; E2E sobre BD viva no ejecutado en Fase 1):**
  - Backend unitarias (**`54/54 PASS`** en 6 archivos): [derivacion-documental-inteligente-fase1.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/derivacion-documental-inteligente-fase1.spec.ts) (`10/10`), [derivaciones.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/derivaciones.spec.ts) (`24/24`), [bloque6a2-derivaciones-sustento.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bloque6a2-derivaciones-sustento.spec.ts) (`4/4`), [permisos-capacidades-coherencia.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/permisos-capacidades-coherencia.spec.ts) (`6/6`), [bola-authorization.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/bola-authorization.spec.ts) (`7/7`) y [tupa-consulta-publica.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/tupa-consulta-publica.spec.ts) (`3/3`).
  - Frontend unitarias (**`3/3 PASS`** en 2 archivos): [DerivacionModalInteligente.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/DerivacionModalInteligente.test.tsx) (`1/1`) y [Bloque6a2DerivacionesSustento.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a2DerivacionesSustento.test.tsx) (`2/2`).
  - Builds: `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, exit `0`) y `npm --prefix frontend run typecheck` + `npm --prefix frontend run build` (exit `0`). Migraciones nuevas: **0**.

---

## 88. Cierre Operativo E2E de Fase 1 (`B_GERIC`, `sigd_lab`)

- **Infraestructura y respaldo:** Docker Desktop + 4 contenedores (`sigd_postgres`, `sigd_redis`, `sigd_minio`, `sigd_mailpit`) recuperados sin recrear volúmenes; rama `B_GERIC`; `sigd_lab` conectado (`76` migraciones hasta M77). Respaldo lógico previo generado y validado (`pg_restore --list`): `C:\Users\Geric\SIGD_BACKUPS\sigd_lab_pre_fase1_e2e_20261203.dump` (`1,032,486` bytes).
- **Caso piloto ejecutado end-to-end (`Mesa de Partes` → `Secretaría Académica`):**
  - Expediente DEMO único `EXP-2026-000036` (`fb4f6f72-b80f-4fc1-b970-ce3a51024975`), procedimiento `[p4-fila-06] Certificado de Estudios Superiores (6 Semestres)` (`DSI`), modalidad `RECOJO_PRESENCIAL`, orden `PAG-2026-000089` (`S/ 124.00`) confirmada por `tesorero_lab` (`REC-2026-000033`).
  - Vista previa PDF (`POST /vista-previa-pdf`) retornó HTTP `200` (`x-sigd-correlativo-consumido: false`) con `0` escrituras en BD ni avance de correlativo.
  - Derivación real (`mesa_partes_lab`) emitió `PROVEÍDO N.º 000001-2026-IESTP-SUIZA/MP` (`c01a988e-b616-423b-ac1c-2b3f65203caa`, `TRZ-PROV-2026-C01A988E`, correlativo `1` en `MP`, SHA-256 `11f24174b7df9e9eb3898fc60366bb9a5ffb0a0fbf8611910771ddfe34392a14` coincidente con MinIO `sigd-lab-documentos`).
  - Recepción formal (`secretario_lab` en `SEC_ACAD`) transicionó `DERIVADO -> EN_REVISION` (`movimientoId` `4cc7b2b3-fd0d-41ce-9d47-70785fee11e1`), generó acuse `ACUSE-INT-2026-4CC7B2B3` (sin simular firma PKI RENIEC), cerró `entrega_documento_interno` (`ACUSADO`) con eventos WORM y trazabilidad completa.
- **Hallazgos corregidos durante el E2E real (sin migraciones):**
  1. [derivacionInteligente.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivacionInteligente.service.ts): `sigd_tra.expediente` no tiene columna `asunto`; se corrigieron las consultas SQL uniendo `sigd_tra.asiento_registro ar` (`COALESCE(ar.asunto, ...)`), junto con ajuste de `key` en [DerivacionModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/DerivacionModal.tsx).
  2. [expedienteActions.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/api/expedienteActions.ts): en `derivar` y `recepcionar`, cuando viene `clave_idempotencia` en la solicitud, ahora se envía sincronizada en la cabecera HTTP `Idempotency-Key` para evitar `409 IDEMPOTENCY_CONFLICT` frente al interceptor global de `apiClient`.
- **Observación UI no bloqueante para seguimiento (sin afectar BD ni Trazabilidad):** en la descarga previa del Proveído PDF antes de recepcionar y en el bloque verde superior post-recepción se visualizó referencia al movimiento inicial automático `78c7b668` (`REGISTRADO -> RECEPCIONADO` de MP) en vez del movimiento `4cc7b2b3` (`DERIVADO -> EN_REVISION` de `SEC_ACAD`), mientras que `Trazabilidad` muestra correctamente `ACUSE-INT-2026-4CC7B2B3` y su PDF oficial.
- **Seguridad, idempotencia e integridad final:** `ciudadano_lab` y `admin_tech_lab` recibieron HTTP `403` en los 3 endpoints internos; `/tramites/consulta-publica/EXP-2026-000036?documento=90000010` devolvió `documentos: []`, `proveidos: []` y sin nombres de personal interno; reenvíos con idempotencia devolvieron HTTP `200` (`idempotente: true`) sin duplicar filas ni alterar el correlativo (`1`). `sigd_lab` final: `36` expedientes (`35` previos intactos + `1` DEMO), `84` `documento_interno`, `1` `entrega_documento_interno`, `173` movimientos. `sigd_prueba` intacta (`428|1|60`).

---

## 89. Corrección de Interfaz del Detalle de Expediente (`/expedientes/:id`, `B_GERIC`, `sigd_lab`)

- **Causa raíz de fechas y acuse en `EXP-2026-000036`:**
  - `fechaPresentacion` real en `sigd_tra.asiento_registro.fecha_ingreso` = `2026-12-03T22:04:36.752Z` (`03 dic. 2026, 17:04` Lima); `fecha_radicacion` legal en `sigd_tra.expediente` = `2026-12-04T13:00:00.000Z` (`04 dic. 2026, 08:00` Lima) por regla legítima de ingreso fuera de horario laboral (`> 16:30`), preservada intacta sin mutar BD. Adicionalmente se corrigió el desfase UTC-5 en fechas civiles `YYYY-MM-DD` (ej. `fechaLimite = 2026-12-25` ahora muestra `25 dic. 2026` en lugar de `24 dic. 2026`) y se unificó el formato `America/Lima` 24h en [expedientePresentacion.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/expedientePresentacion.ts).
  - El acuse `ACUSE-INT-2026-78C7B668` provenía del movimiento automático inicial `RECEPCION` de Mesa de Partes en la misma marca temporal que `DERIVACION`; [derivacionInteligente.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivacionInteligente.service.ts) y [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts) ahora emparejan por `(movimiento_derivacion_id OR secuencia > mt.secuencia)`, mostrando el acuse real `ACUSE-INT-2026-4CC7B2B3` de `Secretaría Académica (SEC_ACAD)`.
- **Enriquecimiento backend sin consultas N+1 y con sanitización RBAC:**
  - [rutadoc.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.types.ts), [rutadoc.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.repository.ts) y [rutadoc.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.controller.ts): `/resumen` expone `fechaPresentacion`, `fueraDeHorario`, `canalIngreso`, `numeroRegistro`, `programaEstudioCodigo/Nombre`, `modalidadEntrega`, `tupaResumen` con versión (`TUPA-2026 · Rev. 1`) y sigla de unidad, `solicitanteResumen.condicionInstitucional/cuentaVerificada`, y `ultimoMovimiento.operadorNombre/Cargo/Rol` (sanitizado a `null` cuando el solicitante consulta en rol ciudadano/contexto `PERSONAL`).
  - [foliacion.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/foliacion.types.ts), [foliacion.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/foliacion.repository.ts) y [foliacion.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/foliacion.service.ts): `GET /foliacion` devuelve nombre real, tipo documental y SHA-256 mediante `LEFT JOIN` único.
- **Rediseño institucional y cero UUIDs visibles en frontend:**
  - [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx), [RutaDocTupa.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocTupa.tsx), [RutaDocFoliacion.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocFoliacion.tsx), [RutaDocTimeline.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocTimeline.tsx), [RecorridoTramiteStepper.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/RecorridoTramiteStepper.tsx), [CertificadoEstudiosPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/CertificadoEstudiosPanel.tsx) y [ObservacionDevolucionInternaPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ObservacionDevolucionInternaPanel.tsx): eliminados todos los UUIDs y IDs numéricos visibles (incluidos modo fallback, modal de solicitante, TUPA, Foliación y Referencia de auditoría), humanizados estados y etiquetas técnicas, corregido el desbordamiento horizontal de botones DocuCore y Live Tracking en `1280px` y `640px`.
- **Verificación tras la última edición:**
  - Backend: `npm run build` (0) + 4 archivos unitarios `rutadoc` (`47/47 PASS`).
  - Frontend: `npm run typecheck` (0) + `npm run build` (0) + 11 suites (`86/86 PASS`, actualizando [rutadoc-g6-04.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/integration/expedientes/rutadoc-g6-04.test.tsx), [Bloque6a2DerivacionesSustento.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a2DerivacionesSustento.test.tsx) y añadiendo caso en [ExpedienteDetalleResumen.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/ExpedienteDetalleResumen.test.tsx)).
  - Invariantes: `sigd_lab` intacta (`36` expedientes, `EXP-2026-000036` fechas históricas sin cambios, `84` `documento_interno`), `sigd_prueba` intacta (`428|1|60`).


---

## 90. Fase 1.2: Correcciones Pendientes y Estabilización (`B_GERIC`, `sigd_lab` — sin migraciones)

- **Respaldo preventivo:** `C:\Users\Geric\SIGD_BACKUPS\sigd_lab_pre_fase1_2_20261203.dump` (`1,041,155` bytes, `pg_restore --list` = `1,563` líneas).
- **1. Permisos Secretaría Académica (`GET /api/v1/tramites/expedientes/:expedienteId/requisitos`):**
  - En [tramites.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.controller.ts), se resuelve custodia efectiva (`estado_actual_expediente.area_actual_id`), `estadoActual` y asignación nominal (`expediente_asignacion`) solo cuando el actor no es titular en contexto `INSTITUCIONAL`, pasando `rolesDeclarados`, `areaId`, `areaCustodiaActualId` y `expedienteAsignadoAUsuarioId` a `authService.autorizar`.
  - Mantiene `200` para `secretario_lab` con custodia en `SEC_ACAD`, especialistas asignados, Mesa de Partes en ingreso y titular ciudadano; conserva `403` para expedientes ajenos, modo `PERSONAL` sobre recursos ajenos y `admin_tech_lab` (`PODER_TECNICO_SIN_ACCESO_EXPEDIENTES`), registrando auditoría de lectura (`CONSULTA_REQUISITOS_EXPEDIENTE`) en `sigd_audit.bitacora_auditoria`.
- **2. Clasificación Documental Correcta (sin mutar WORM):**
  - Nuevo [clasificacionDocumental.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/clasificacionDocumental.util.ts): clasifica los 10 tipos (`FUT_SOLICITUD`, `CARGO_RECEPCION`, `ANEXO`, `ORDEN_PAGO`, `COMPROBANTE_PAGO`, `PROVEIDO`, `ACUSE_RECEPCION`, `MEMORANDO`, `INFORME`, `CERTIFICADO`) y 4 orígenes (`APORTADO_CIUDADANO`, `GENERADO_SISTEMA`, `EMITIDO_AREA`, `RESULTADO_FINAL`), con rectificación trazable no destructiva para históricos WORM marcados como `ACTA` (`clasificacionRectificada.aplicada = true`) y `resolverTiposDocumentalesIngreso` evitando selección alfabética de `'ACTA'`.
  - Integrado en [mesaPartesDigital.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/mesaPartesDigital.service.ts), [radicacionVirtual.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/radicacionVirtual.service.ts), [ventanillaPresencial.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/ventanillaPresencial.service.ts), [flujosOperativosSuiza.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/flujosOperativosSuiza.service.ts), [rutadoc.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.controller.ts), [foliacion.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/foliacion.repository.ts) y [derivacionInteligente.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivacionInteligente.service.ts).
- **3. Plazos, Feriados Nacionales Perú y Suspensiones:**
  - Nuevo [feriadosPeru.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/feriadosPeru.util.ts), [sla.calendario.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/sla.calendario.ts) (`CalendarioLaboralPostgresRutaDoc` fusionando `sigd_org.calendario_laboral` con base legal nacional del Perú), [sla.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/sla.types.ts), [sla.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/sla.service.ts) (fechas civiles `America/Lima`, suspensiones `OBSERVACION -> CORRECCION`, metadata `PROVISIONAL_BASE_LEGAL_PERU` vs `OFICIAL_INSTITUCIONAL`), [app.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/app.ts) y `crearProveedorFeriados` en `radicacionVirtual.service.ts`.
  - En `EXP-2026-000036` (`p4-fila-06`, 15 días hábiles desde `2026-12-04`), el vencimiento pasa de `25/12/2026` (Navidad) a **`30/12/2026`** excluyendo `08/12`, `09/12` y `25/12` como cálculo referencial pendiente de calendario institucional oficial en `sigd_org.calendario_laboral`.
- **4 y 5. Acuses, Trazabilidad y Vínculos Institucionales:**
  - Reforzado filtro `estado_nuevo = 'EN_REVISION'` en `derivacionInteligente.service.ts` y `derivaciones.controller.ts` y diferenciada `"Recepción automática inicial"` vs `"Recepción formal en <Área>"` en [trazabilidad.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/trazabilidad.service.ts).
  - En [vinculoInstitucional.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/vinculoInstitucional.types.ts), [vinculoInstitucional.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/vinculoInstitucional.repository.ts), [vinculoInstitucional.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/vinculoInstitucional.service.ts), [vinculoInstitucional.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/vinculoInstitucional.router.ts) y `rutadoc.controller.ts`: expone `verificado`, `resumenAcademico` en `GET /identidad/mis-vinculos`, separa `cuentaActiva` vs `vinculoVerificado` (`ciudadano_lab` muestra `SOLO_CUENTA_CIUDADANA` sin falso `✓ Identidad verificada` ni autocompletado autorizado).
- **6. Interfaz coherente y verificación:**
  - Actualizados [rutadoc.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.dto.ts), [rutadoc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.service.ts), [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx), [RutaDocSla.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocSla.tsx) y [RutaDocTimeline.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/RutaDocTimeline.tsx).
  - Backend: `npm run build` (`0`) y `13/13` suites unitarias (`141/141 PASS`). Frontend: `tsc --noEmit` (`0`), `npm run build` (`0`) y `3/3` suites (`28/28 PASS`).
  - Validación en vivo HTTP + navegador (`secretario_lab` en `1280×900` y `640×900`): `0` errores JS, `0` HTTP 4xx/5xx al cargar detalle/requisitos/trazabilidad, `0` UUIDs visibles, `0` overflow horizontal. `sigd_lab` = `36|84|173` (+ `3` auditorías lectura), hashes WORM intactos; `sigd_prueba` = `428|1|60`.

---

## 91. Ventas TUPA (`COORD_MFOR` / `COORD_PAGR`) y Contingencia de Firma Física Escaneada (`B_GERIC`, `sigd_lab`)

- **A1/A2 — Habilitación completa de Ventas TUPA (`SOLICITUD_COMERCIAL` con verificación de stock previa al cobro):**
  - Migración aditiva [80_sigd_lab_ventas_tupa_completo.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/80_sigd_lab_ventas_tupa_completo.sql) y reversión [80_sigd_lab_ventas_tupa_completo.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/80_sigd_lab_ventas_tupa_completo.rollback.sql) registradas en `MANIFIESTO_RBAC02_LAB` de [migrate-rbac02-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/migrate-rbac02-lab.ts): reasigna **Mangos** (`p2-fila-09` v3) a **Forestal (`COORD_MFOR`)** (superando v1/v2) y habilita `p2-fila-10` y `p3-fila-01..07` en **Agropecuaria (`COORD_PAGR`)**, incluyendo variantes de `p3-fila-04` (`ESTANDAR_50`, `ESPECIAL_55`).
  - Catálogo y UI alineados en [tupa.catalogo-reglas.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tupa.catalogo-reglas.ts), [tupaFormulariosConfig.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/data/tupaFormulariosConfig.ts), [areaPresentacion.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/areaPresentacion.ts), [seed-lab-isolated.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/seed-lab-isolated.ts), [bloque3-comercial.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/bloque3-comercial.spec.ts), [tupaHabilitacionIntegral.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/tupaHabilitacionIntegral.spec.ts), [tupa-habilitacion-integral.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/tramicore/tupa-habilitacion-integral.spec.ts), [bloque3-atencion-comercial.isolated.test.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/integration/domains/lab/bloque3-atencion-comercial.isolated.test.ts) y [Bloque3AtencionComercial.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque3AtencionComercial.test.tsx).
- **A4 — Plan de contingencia por firma/sello físico escaneado (sin lector HID/Bit4id activo):**
  - Validador compartido [pdfEscaneado.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/shared/utils/pdfEscaneado.util.ts) (`%PDF-`, `200 B..15 MB`, cálculo SHA-256) e inclusión de `/api/v1/expedientes` en `RUTAS_INGESTA_DOCUMENTAL` (`50mb`) de [app.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/app.ts).
  - **Certificados (`RutaDoc`):** [flujoCertificado.schemas.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/flujoCertificado.schemas.ts), [flujoCertificado.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/flujoCertificado.service.ts) (`FIRMA_FISICA_ESCANEADA` / `ESCANEO_FISICO_PDF` en `sigd_doc.firma_digital_documento`, manteniendo entrega por correo/casilla/presencial) y UI opcional en [CentroIdiomasFlujoPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/CentroIdiomasFlujoPanel.tsx).
  - **Documentos internos (`DocuCore`, bloqueando `RES`):** `POST /api/v1/documentos/memorandos/:id/firma/contingencia-escaneada` en [memorandos.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.types.ts), [memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts) y [memorandos.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.router.ts) sin relajar restricciones PKI de `sigd_doc.firma_documento_interno` (M59).
- **Verificación tras la última edición:** `BE_BUILD=0`, `FE_BUILD=0`, Backend Vitest unitarios `6/6` archivos (`63/63 PASS`, incl. `mejoras-flujo-documental.spec.ts` `8/8`) y Frontend Vitest `6/6` archivos (`52/52 PASS`). Docker Desktop offline al momento de verificación (`sigd_lab` pendiente de aplicar M79/M80 con `npm --prefix backend run lab:migrate:rbac02`).

---

## 92. Integración Nativa Local de Firma Digital DNIe vía Windows PC/SC + SmartCard KSP (`B_GERIC`, `sigd_lab` — sin migraciones)

- **Diagnóstico hardware real (`BIT4ID miniLector EVO v2 0` + DNIe RENIEC `61006146` en Windows 11):**
  - El portal RENIEC ClickOnce (`cddnie-app.exe`) es bloqueado por *Control Inteligente de Aplicaciones* de Windows 11 al carecer de firma reconocida, y `Bit4id PKI Manager 1.4.11.861` (`bit4xpki.dll`) colisiona con `Peru eID Card` sin tratarse de un error de PIN (`3 intentos restantes` intactos).
  - En contraste, el sistema operativo expone los certificados reales (`FIR`, `AUT`, `CIF`, emisor `CN=ECEP-RENIEC CA Class 2 II`) mediante **`Microsoft Smart Card Key Storage Provider`** y **`winscard.dll`**, permitiendo leer la ranura, ATR y certificados públicos sin PIN y ejecutar firmas RSA-SHA256 reales disparando el diálogo nativo seguro de Windows (**CredUI**) sin intermediarios externos ni exposición de PIN hacia Node.js o el navegador.
- **Implementación Backend:**
  - [padesIncremental.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesIncremental.util.ts): generador incremental `/Type /Sig` (`/ByteRange` + `/Contents`) que preserva byte a byte el prefijo del PDF preparado por DocuCore y ensambla el CMS `SignedData` DER con firma externa RSA-SHA256.
  - [lectorWindowsPcSc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/lectorWindowsPcSc.service.ts): integración directa PC/SC (`winscard.dll` mediante `SCARD_READERSTATE` con `IntPtr`/`StringToHGlobalUni` y `ref struct`) + `X509Store("My", "CurrentUser")` + firma RSA-SHA256 vía `RSACng.SignData` (UTF-8 `[Console]::OutputEncoding`, búsqueda offline en almacenes `CA`/`Root` evitando bloqueos AIA de red y extracción precisa `SN=`/`PNOPE-` sin colisión con `S=`).
  - [dnieFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.service.ts): `CertificateIdentityExtractor` soporta prefijos `PNOPE-` / `ECEP-RENIEC`; `DnieTrustStore.registrarThumbprintHardwareVerificado` solo acepta thumbprints verificados localmente cuando `SIGD_LAB_MODE === 'true'` y `NODE_ENV`/`APP_ENV !== 'production'` (mantiene rechazo estricto de autofirmados).
  - [dnieFirma.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.router.ts): rutas autenticadas `GET /estado-lector`, `GET /leer-tarjeta`, `POST /prueba-criptografica`, `GET /bridge/estado` y `POST /bridge/firmar` (validando `IDENTIDAD_NO_COINCIDE` antes de invocar CredUI para no gastar intentos de PIN).
  - [memorandos.types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.types.ts), [memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts) y [memorandos.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.router.ts): proveedor `WINDOWS_SMARTCARD_KSP` y endpoint `POST /:id/firma/firmar-local-pades` compatibles con `PadesVerifierService` y el contrato previo de `GET /firma/estado-mecanismo`.
- **Implementación Frontend y Entorno Lab:**
  - [LocalBridgeDniProvider.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/dnie/LocalBridgeDniProvider.ts), [dnieAdapter.factory.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/dnie/dnieAdapter.factory.ts), [frontend/.env.lab](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/.env.lab) y [frontend/.env.lab.example](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/.env.lab.example): uso automático de `/api/v1/firma/dnie/bridge` vía `apiClient` (`timeout: 120000`) cuando `VITE_DNIE_BRIDGE_URL` está definida fuera de Vitest.
  - [LectorDnieBit4idModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/firma/LectorDnieBit4idModal.tsx), [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts) y [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx): lectura real en chip sin CAN obligatorio, botón `"Probar Firma Criptográfica Ahora"` conectado a `/prueba-criptografica`, detección en vivo del lector en `PENDIENTE_FIRMA`, botón `"Firmar con Lector DNIe Local (Windows KSP)"` y panel de contingencia física escaneada.
- **Regla operativa/seguridad:** Nunca solicitar, guardar ni registrar PINs en el servidor o código. La arquitectura nativa Windows PC/SC funciona directamente cuando el backend/estación corre localmente en Windows; desde un servidor Linux remoto seguiría requiriendo un agente local en la PC del usuario por aislamiento del navegador.
- **Verificación tras la última edición:**
  - `npm --prefix backend run build` (`tsc -p tsconfig.build.json`, `exit 0`); `npm --prefix frontend run build` (`tsc --noEmit && vite build`, `exit 0`).
  - Backend Vitest: `4/4` suites (`49/49 PASS`), incluyendo [lector-windows-pcsc.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/lector-windows-pcsc.spec.ts) (`4/4`), [dnie-firma-5i.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/dnie-firma-5i.spec.ts) (`28/28`), [bloque5b3-fase2b2a-evidencia-firma.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/bloque5b3-fase2b2a-evidencia-firma.spec.ts) (`9/9`) y [mejoras-flujo-documental.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/mejoras-flujo-documental.spec.ts) (`8/8`).
  - Frontend Vitest: `5/5` suites (`45/45 PASS`: `ResolverModalDnie.test.tsx`, `Fase5HPortalesContextos.test.tsx`, `EditarMemorandoPlantillasRicardo.test.tsx`, `refirmaGateway.test.tsx`, `useRefirmaGateway.test.ts`).
  - Hardware + HTTP en vivo (`sigd_lab` `:3001`/`:5174` activos): `GET /estado-lector` (`401` sin token; `200` con token detectando `BIT4ID miniLector EVO v2 0`, ATR real y DNIe `61006146`), `GET /leer-tarjeta` (`200`), `GET /bridge/estado` (`200`) y `POST /bridge/firmar` rechazando con `422 IDENTIDAD_NO_COINCIDE` al comparar `director_lab` (`90000007`) vs DNIe físico (`61006146`) antes de abrir CredUI. `sigd_prueba` (`expediente|documento_interno|movimiento_tramite`): `428|1|321` intacta.
- **Cuenta de laboratorio aislada para firma real DNIe (`sigd_lab` únicamente):**
  - Nuevo script idempotente [provision-dnie-lab-director.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/provision-dnie-lab-director.ts) (validado por `cargarYValidarEntornoLab()` y `validarAislamientoLaboratorio()`): creó `director_dnie_lab` (`director.dnie.lab@sigd-lab.local`, DNI `61006146`, clave sintética `LabDnieDir#2026!`, rol `DIRECTOR`, área `DIR`, cargo `LAB_DIRECTOR`, perfil operativo `APROBADOR_DIRECCION`, vínculo `DIRECTIVO` verificado sintético, habilitación `ACTIVA` y `facultad_despacho`) con fecha histórica `2026-01-01` para no desplazar la autoridad principal `director_lab` en consultas `LIMIT 1`.
  - Habilitada `sigd_doc.sigla_documental_area.aprobado_oficial = true` únicamente para `DIR` en `sigd_lab` (preservando `SDA` y `CI` intactas para no alterar pruebas aisladas), verificado en vivo con `LOGIN=200`, `/leer-tarjeta -> encontradoEnPadron:true, rolInstitucional:"Director"` y `/memorandos/capacidades -> puede_preparar_firma:true, bloqueado_por_gobernanza:false`. `sigd_prueba` intacta (`428|1|321`).
- **Hallazgo crítico de escritorio aislado Windows (`WinSta0\exebox-...` vs `WinSta0\Default`):**
  - Al iniciar `npm --prefix backend run lab:start` desde el shell del agente, el proceso hereda un escritorio aislado (`exebox-...`) de `Session 1`, haciendo que Windows lance `CredentialUIBroker.exe` (`Seguridad de Windows`) fuera del escritorio visible del usuario (`WinSta0\Default`).
  - Solución fail-closed y UX frontal: [lectorWindowsPcSc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/lectorWindowsPcSc.service.ts) ahora reporta `escritorioWindows` y `escritorioInteractivoVisible`, falla inmediatamente con HTTP `409 BACKEND_EN_ESCRITORIO_AISLADO` antes de lanzar `SignData` si no corre en `Default`, y enlaza `CngProperty("HWND Handle")` a un `Form` WinForms `TopMost` + `SetForegroundWindow` para garantizar que el cuadro de PIN de Windows emerja al frente en `WinSta0\Default`. [LectorDnieBit4idModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/firma/LectorDnieBit4idModal.tsx) y [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx) muestran el aviso preventivo y pausan el sondeo USB mientras espera la confirmación de PIN.

---

## 93. Bypass Nativo PC/SC (`winscard.dll` + `credui.dll`) para Evitar Error `0x8010001F` de Bit4id CSP/KSP (`B_GERIC`, `sigd_lab`)

- **Causa raíz verificada en hardware real de `"Error al validar el PIN. Código de error: 0x8010001F"`:**
  - El PIN del usuario **NO estaba incorrecto**: la consulta directa `00 20 00 81` (sin Lc, sin consumir intentos) al chip respondió **`63 C5`** (5 intentos intactos en los slots `0x81` `Sign PIN`, `0x82` `Card PIN` y `0x83` `Encr PIN`).
  - `Bit4id Universal Middleware 1.4.11.861` (`bit4ucsp1.dll` / `bit4xpki.dll` / `bit4KSP.dll`) corrompe el identificador de contenedor con nulos UTF-16 incrustados en `PrKDF (70 02)` (`ASE_Container#{\0F\0I\0R\0_\0E\0C\0E\0P\0-\0S\0i\0g\0 \0 \0}`), provocando error en Windows CryptoAPI / CredUI (`0x8010001F`, *Event ID 623* por transacción exclusiva de 5 s sin actividad) y en `Bit4id PKI Manager`.
- **Protocolo chip RENIEC DNIe (`"Peru eID Card"`, `ATR 3BDC18FF8191FE1FC38073C821136605036351000250`) inspeccionado en solo lectura:**
  - `EF.DIR (2F 00)` -> AID `E8 28 BD 08 0F D2 50 47 65 6E 65 72 69 63` (`14` bytes); `EF.ODF (50 31)` -> `AODF 70-01`, `PrKDF 70-02`, `CDF 70-05`.
  - Certificados directos en el chip: `00 1D` (`FIR` `BED62C76...`, `NonRepudiation`, `keyRef=0x01`, `pinRef=0x81`), `00 1C` (`AUT` `A1D5EB99...`, `DigitalSignature`, `keyRef=0x02`, `pinRef=0x82`), y jerarquía CA completa en `00 18` (`ECEP-RENIEC CA Class 2 II`), `00 19` (`ECEP-RENIEC`) y `00 1A` (`ECERNEP PERU CA ROOT 3`).
  - `AODF (70 01)` define `"Sign PIN"` con `pinType=2` (`ascii-numeric`), `minLength=4`, `storedLength=8`, `maxLength=8`, `PinFlags=03 03 02 C8 00` (`needs-padding=0`, `padChar` ausente) y solo algoritmos `0x42` (`SHA256_RSA_PKCS`) y `0x12` en `MSE:SET DST (00 22 41 B6)` -> `PSO:CDS (00 2A 9E 9A)` (`69 85` sin PIN; `6A 88` en el resto de `0x00..0xFF`).
- **Solución implementada sin software intermedio de terceros:**
  - [lectorWindowsPcSc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/lectorWindowsPcSc.service.ts):
    - `SCRIPT_PROBE_WINSCARD` lee directamente vía `winscard.dll` los certificados DER (`00 1D`, `00 1C`) y cadena CA (`00 18`, `00 19`, `00 1A`) del chip (`SIGD Native PC/SC IAS-ECC (winscard.dll)`), sin depender de `Bit4id` ni del almacén de certificados de Windows (manteniendo respaldo `CurrentUser\My` solo si el chip no expone AID IAS-ECC).
    - `SCRIPT_SIGN_WINDOWS_KSP` ejecuta: (1) preflight rápido liberando la transacción antes de mostrar UI para evitar timeout *Event ID 623*; (2) captura local del PIN en `credui.dll` (`CredUIPromptForWindowsCredentials`, nunca en Node/HTTP, borrando búferes nativos y administrados); (3) transacción `< 1 s` en orden estricto SSCD (`SELECT AID` -> `MSE:SET 00 22 41 B6` -> `VERIFY 00 20 00 pinRef` -> `PSO:CDS 00 2A 9E 9A`, probando variantes `DI51`/`H32`/`EXT256`/`HASH_CDS`, `keyRef=0x01/0x81`, `alg=0x42/0x12`) validada matemáticamente con `RSA.VerifyHash(sha256, sig, SHA256, Pkcs1)` y desconexión `SCARD_RESET_CARD (1)` para invalidar la sesión del PIN en chip tras firmar.
    - Exporta `mapearErrorWindowsKsp` cubierto con pruebas en [lector-windows-pcsc.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/lector-windows-pcsc.spec.ts) (`5/5 PASS`).
  - Nota operativa: [start-lab.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/start-lab.ts) ejecuta `tsx src/server.ts` sin `--watch`, por lo que requiere reiniciar `npm --prefix backend run lab:start` cuando cambie código backend.
  - **Fix `spawn ENAMETOOLONG`:** Al crecer `SCRIPT_PROBE_WINSCARD` y `SCRIPT_SIGN_WINDOWS_KSP` por encima del límite de 32,767 caracteres de `CreateProcessW` en Windows cuando se pasaban por `-EncodedCommand` (UTF-16LE + Base64), `ejecutarPowerShellPcSc` ahora escribe un `.ps1` temporal con BOM UTF-8 en `os.tmpdir()` (`sigd-pcsc-<uuid>.ps1`, modo `0600`), lo ejecuta vía `-ExecutionPolicy Bypass [-STA] -File` y lo elimina en `finally` (también conserva `$inBuf`/`$cbPack` en el fallback `0x01` de CredUI).
  - **Hallazgo real sobre `PIN_INCORRECTO` vs `ISO 6985` en chip NXP `Peru eID Card` (`2024`, OID `1.3.6.1.4.1.28137`, `ASECSP` / `mscp`):**
    - Se confirmó en hardware real que `VERIFY Sign PIN (00 20 00 81)` **sí devuelve `9000`** (`PIN_81_CTR` intacto en `63C5` = 5 intentos) tanto antes como después de `MSE:SET 41 B6`.
    - El falso mensaje *"El chip del DNIe rechazó el PIN ingresado al intentar firmar"* se debió a que `mapearErrorWindowsKsp` tenía la expresión `/wrong|incorrect|8010006B|PIN/i`, que capturaba la subcadena `REPIN=` dentro de `PSO_CDS_NO_VALID_SIG:...` ocultando el código real `6985`. Se corrigió `mapearErrorWindowsKsp` para distinguir explícitamente `PSO_CDS_NO_VALID_SIG` (`422 CHIP_DNIE_REQUIERE_CANAL_MINIDRIVER`) y `VERIFY_(PIN|REAUTH)_SW_...` (`422 CHIP_DNIE_ESTADO_VERIFICACION`), renombrando la traza a `REAUTH=` y exigiendo coincidencia explícita de PIN rechazado (`\b(wrong\s+pin|incorrect\s+pin|pin\s+incorrecto|8010006B|SCARD_W_WRONG_CHV)\b`).
    - Diagnóstico APDU exhaustivo (incluyendo `EF.DIR` con AID `E8 07 04 00 7F 00 07 03 02`, `EF.7001`/`7002` completos, `MSE` `41 A4/B6/B8`, `PSO` `9E 9A`, `90 A0` con TLV `80+90`, `80 86`, `INT_AUTH`): este chip NXP/RENIEC `2024` devuelve `6985` en comandos planos `CLA=00` sin canal criptográfico/Minidriver oficial del fabricante; además `HKLM\...\Calais\SmartCards` estaba vacío antes de instalar el controlador oficial de RENIEC (`RENIEC-DNIe.exe`) y `Bit4id Universal MW 1.4.11.861` (`bit4xpki.dll`) traía deshabilitados `dni_peru`/`iasecc`/`athena` en `ALW-ENBL`.
    - **Controlador oficial RENIEC/Athena verificado tras reinicio:** El usuario desinstaló `Bit4id Universal MW` e instaló `RENIEC-DNIe.exe` (`Athena Smartcard Solutions CiaMD.dll 7.5.1.4`, perfil `CJCOP3` en `Calais\SmartCards`), poblando `CurrentUser\My` con los 3 certificados (`FIR`, `AUT`, `CIF`) con `HasPrivateKey=True` bajo `Microsoft Smart Card Key Storage Provider` (`certutil -scinfo -silent`: *Prueba de coincidencia de clave pública correcta*).
    - **Enrutamiento KSP-first tras preflight PC/SC en [lectorWindowsPcSc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/lectorWindowsPcSc.service.ts):** Tras el preflight físico PC/SC (que verifica lector/chip presente y obtiene thumbprint y cadena CA real), `SCRIPT_SIGN_WINDOWS_KSP` consulta primero `CurrentUser\My`: si Windows ya expone la clave privada de tarjeta inteligente (`Microsoft Smart Card Key Storage Provider` / `RSACng` o `RSACryptoServiceProvider`), firma directamente en **un único diálogo PIN nativo de Windows** sin duplicar prompts; si no existe Minidriver en la PC, conserva la ruta directa PC/SC IAS-ECC.
- **Verificación tras la última edición (`KSP-first` + `CiaMD.dll 7.5.1.4` + Docker lab levantado):**
  - `npm --prefix backend run build` (`0`); AST de `SCRIPT_SIGN_WINDOWS_KSP` (`PS_PARSE_OK LINES=703`).
  - Backend Vitest firma/PC-SC (`5/5` archivos, `109/109 PASS`: `refirmaGateway.spec.ts` `33/33`, `firmaSession.spec.ts` `18/18`, `firma.service.spec.ts` `25/25`, `lector-windows-pcsc.spec.ts` `5/5`, `dnie-firma-5i.spec.ts` `28/28`).
  - Hardware e infraestructura verificados: `consultarEstadoLectorWindows()` -> `CERTIFICADO_VALIDO` (`BIT4ID miniLector EVO v2 0`, `certsCount=2`), `leerTarjetaDnieWindows()` -> DNI `61006146` (`SALAS ORMEÑO GERIC ALDAIR`), `TMP_LEFTOVERS: 0`; contenedores Docker (`sigd_postgres`, `sigd_redis`, `sigd_minio`, `sigd_mailpit`) en estado `healthy` y memorando lab `8b6d50e8-e11c-498f-bdd2-bbe4e2117ccc` listo en `PENDIENTE_FIRMA` (`sigd_prueba` `exp_tra=428`).

### 94. Estampa Visual PAdES con Logo IESTP "Suiza" en Firma Local DNIe (2026-12-05)
- **Situación inicial verificada:** El usuario completó exitosamente la firma PAdES real con DNIe físico del memorando `8b6d50e8-e11c-498f-bdd2-bbe4e2117ccc` (`MEMORANDO N.º 000001-2026-IESTP-SUIZA/DIR`, ahora en estado `FIRMADO` e inmutable WORM en `sigd_lab`), y reportó que el PDF firmado no mostraba estampa gráfica visible de firma digital (porque `prepararRevisionIncrementalPdfPades` inyectaba únicamente un diccionario `/Type /Sig` invisible sin anotación `/Subtype /Widget` ni `/AP /N`).
- **Solución implementada (sin alterar bytes previos a la firma):**
  - **[logoInstitucional.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/shared/logoInstitucional.ts):** Mantiene `backend/src/assets/logo-suiza.png` y agrega `frontend/public/Logo-final-Suiza-2048x2048.png` como ruta de respaldo para `obtenerLogoSuizaPngBuffer()`.
  - **[padesEstampaVisual.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesEstampaVisual.util.ts):** Nuevo módulo generador de la estampa visual PAdES (`ANCHO_ESTAMPA_FIRMA = 248`, `ALTO_ESTAMPA_FIRMA = 64`):
    - Renderiza el diseño `FIRMA DIGITAL` solicitado con cuadro izquierdo enmarcado (logo oficial del IESTP "Suiza" en PNG RGBA + texto `FIRMA` / `DIGITAL`) y columna derecha centrada verticalmente respecto al badge (`Firmado digitalmente por:`, nombre en mayúsculas hasta 2 líneas, `DNI`, `Motivo` y `Fecha` en zona `America/Lima` con `formatearFechaEstampaLima`).
    - `detectarRectEstampaFirmaPdf` calcula las coordenadas en la última página sin modificar el PDF base: centra dentro de la caja reservada `320 x 82` si existe (`memorandoPdf.service.ts`), ubica el sello debajo del bloque de cargo/nombre si detecta la línea horizontal de firma de `ricardoMemorandoPdf.helper.ts`, o usa respaldo en el tercio inferior.
  - **[padesIncremental.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesIncremental.util.ts):** Agrega `prepararRevisionIncrementalPdfPadesConEstampa`, conservando intacto byte a byte `0..pdfPreparado.length` (compatibilidad 100 % con `PadesVerifierService` / `sha256Prefijo`), actualizando `/AcroForm` (`/SigFlags 3`), `/Annots` de la última página y el widget `/Subtype /Widget /FT /Sig /AP /N`, y emitiendo tabla `/Type /XRef` (`/W [1 4 2]`) cuando el PDF original usa streams XRef (como `pdf-lib`) o `xref` clásico cuando corresponde. Mantiene `prepararRevisionIncrementalPdfPades` sin ruptura.
  - **[lectorWindowsPcSc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/lectorWindowsPcSc.service.ts) y [memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts):** Enlazan `firmarPdfPadesConWindowsKsp` y el flujo de firma local de memorandos para pasar nombre del firmante, DNI y motivo (`Soy el autor del documento`) hacia `prepararRevisionIncrementalPdfPadesConEstampa`.
- **Verificación tras la última edición (`2026-12-05`):**
  - `npm --prefix backend run build` (`BUILD_EXIT=0`).
  - Backend Vitest (`tests/unit/domains/docucore/`): `8/8` archivos, `130/130 PASS` (`refirmaGateway.spec.ts` `33/33`, `firmaSession.spec.ts` `18/18`, `firma.service.spec.ts` `25/25`, `lector-windows-pcsc.spec.ts` `6/6` incluyendo prueba real de Widget visual PAdES con logo Suiza sobre PDF `/Type /XRef` superando `PadesVerifierService`, `plantillasRicardoVersionadas.spec.ts` `6/6`, `institucionalPdf.spec.ts` `5/5`, `bloque5b3-fase2b2a-evidencia-firma.spec.ts` `9/9`, `dnie-firma-5i.spec.ts` `28/28`).
  - Prueba visual y estructural sobre copia del PDF real `memorando-firmable-cvd.pdf` (`136,652` bytes, `A4` `595.28 x 841.89`, `Rect=[173.64, 359.85, 421.64, 423.85]`): inspección pixel-a-pixel vía PyMuPDF tanto con nombre normal (`5` líneas) como con nombre largo (`2` líneas envueltas) confirmando simetría vertical, logo Suiza nítido sin colisiones ni solapamientos, y `PadesVerifierService` aprobado con `sha256Match: true`. Contenedores Docker (`sigd_postgres`, `sigd_redis`, `sigd_minio`, `sigd_mailpit`) `healthy` y `TMP_LEFTOVERS=0`.

### 95. Unificación de Orden de Firma Única en Memorandos PDF (`248 × 64 pt` sin Doble Firma, 2026-12-05)
- **Problema corregido (`MEMORANDO N.º 000002`):** En documentos preparados con [ricardoMemorandoPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/ricardoMemorandoPdf.helper.ts), la plantilla dibujaba arriba la línea horizontal manuscrita (`210 pt`), el nombre completo en negrita y el cargo, y al firmar se agregaba debajo el recuadro `FIRMA DIGITAL` generando doble bloque de firma y repetición del nombre; en `MEMORANDO_A4_V1` la caja reservada previa era de `320 × 82 pt` usando coordenadas serializadas por `pdf-lib` (`1 0 0 1 bx by cm ... 0 0 m ...`).
- **Cambios implementados:**
  - **[padesEstampaVisual.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesEstampaVisual.util.ts):**
    - `construirScratchPdfEstampaFirma` enmarca en el cuadro izquierdo (`55 × 53 pt`) **únicamente** el logo del IESTP "Suiza" (`43 × 43 pt`, sin `FIRMA DIGITAL` dentro del recuadro del logo), gana ancho horizontal en la columna derecha (`175 pt` libres) y coloca **`FIRMA DIGITAL`** en negrita justo debajo de `Fecha: ...` como cierre del bloque de metadatos.
    - Exporta `dibujarRecuadroReservaFirmaDigitalPdf`: reserva un único recuadro centrado de `248 × 64 pt` (borde punteado interno de `247 × 63 pt` en `bx + 0.5, by + 0.5`) debajo de `Atentamente,`, con estado pendiente de suscripción y una sola línea centrada de cargo/unidad debajo del recuadro (reutilizando `sanitizarTextoWinAnsi` de [institucionalPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/institucionalPdf.helper.ts) para preservar `—` y caracteres WinAnsi).
    - `construirScratchPdfEstampaFirma` agrega fondo sólido opaco completo (`0, 0, 248, 64`) bajo el borde guinda para cubrir el 100 % del recuadro punteado previo al firmar sin bordes residuales.
    - `detectarRectEstampaFirmaPdf` agrega `buscarRectanguloEnStream` (reconociendo tanto `1 0 0 1 bx by cm ... 0 0 m ...` de `pdf-lib` como `re` literal) y prioriza `247 × 63` / `248 × 64` (Prioridad 1 exacta), conservando retrocompatibilidad con `320 × 82` (Prioridad 2) y línea `210 pt` (Prioridad 3).
  - **[ricardoMemorandoPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/ricardoMemorandoPdf.helper.ts) (`MEMORANDO_A4_V2` / `MEMORANDO_NSP_A4_V1`) y [memorandoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoPdf.service.ts) (`MEMORANDO_A4_V1`):** Cuando `firma_requerida !== false` y el modo no es `EMITIDO_SIN_FIRMA`, ambos invocan `dibujarRecuadroReservaFirmaDigitalPdf` directamente después de `Atentamente,`, eliminando la línea manuscrita y la duplicación de nombre; documentos sin firma digital (`EMITIDO_SIN_FIRMA` / proveídos) mantienen su formato original.
- **Verificación tras la última edición (`2026-12-05`):**
  - `npm --prefix backend run build`: `BUILD_EXIT=0`.
  - `npm --prefix backend run test:unit -- tests/unit/domains/docucore`: **25/25 archivos, 314/314 pruebas PASS** (`DOCUCORE_UNIT_EXIT=0`, incluyendo `lector-windows-pcsc.spec.ts` `7/7` validando reemplazo exacto `248 × 64` en `MEMORANDO_A4_V1` y `MEMORANDO_A4_V2`, orden `FIRMA DIGITAL` posterior a `Fecha:` y `PadesVerifierService`, más `plantillasRicardoVersionadas.spec.ts` `6/6` preservando 1 página NSP y aislamiento).
  - Verificación visual vía PyMuPDF en nombre normal (`5+1` líneas) y nombre largo de 2 líneas (`6+1` líneas) dentro de `MEMORANDO_A4_V2`: recuadro izquierdo limpio solo con el escudo del IESTP "Suiza", `FIRMA DIGITAL` nítido debajo de `Fecha:`, cobertura opaca total sin bordes punteados sobrantes, cargo `[LABORATORIO] Director General — Dirección General` limpio debajo y `TMP_LEFTOVERS=0`.

### 96. Corrección del Visor Derecho `PanelVistaPreviaA4` y `vista-previa-pdf` en Documentos Firmados (2026-12-05)
- **Causa raíz verificada en `1d2543b3-1b99-4b15-b381-a40b953a4f54` (`18:20:21`):** Al firmar con DNIe, `memorando-firmado.pdf` (`286,690` bytes) sí se generó e inscribió correctamente con el escudo del IESTP "Suiza", nombre, DNI, motivo, fecha con hora (`18:19:58-0500`) y `FIRMA DIGITAL` debajo de la fecha. Sin embargo, el visor derecho integrado ([PanelVistaPreviaA4.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelVistaPreviaA4.tsx)) consumía `GET /api/v1/documentos/institucionales/:id/vista-previa-pdf`, cuya implementación (`generarVistaPreviaPdf` en [memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts)) devolvía siempre `storage.obtenerPdfPreparado(...)` (el PDF sin firmar con `[ESPACIO RESERVADO PARA FIRMA DIGITAL]`) aun cuando `doc.estado` era `FIRMADO` o `EMITIDO`, además de omitir `estadoActual` y `sha256_firmado` en `versionGuardadaKey`.
- **Solución aplicada:**
  - **[memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandos.service.ts):** `generarVistaPreviaPdf` prioriza `this.storage.obtenerPdfFirmado(id, doc.sha256_firmado)` cuando `doc.estado === 'FIRMADO' || doc.estado === 'EMITIDO'` y `doc.sha256_firmado` está presente (propagando errores de integridad `INTEGRIDAD_PDF_COMPROMETIDA` sin fallback; solo continúa hacia `obtenerPdfPreparado` si recibe `PDF_FIRMADO_NO_ENCONTRADO`).
  - **[PanelVistaPreviaA4.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelVistaPreviaA4.tsx), [ModalVistaPreviaPdf.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/ModalVistaPreviaPdf.tsx) y [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx):** `EditarMemorandoPage` incluye `estadoActual` y `sha256_firmado` en `versionGuardadaKey`, `PanelVistaPreviaA4` incluye `estadoDocumento` en las dependencias de recarga y ambos `<iframe>` usan `key={pdfUrl}` para desmontar/remontar inmediatamente el visor PDF del navegador tras firmar.
- **Verificación tras la última edición (`2026-12-05`):**
  - Backend: `npm --prefix backend run build` (`BE_BUILD_EXIT=0`) y `npm --prefix backend run test:unit -- tests/unit/domains/docucore` (**25/25 archivos, 315/315 pruebas PASS**, incluyendo prueba unitaria nueva en [lector-windows-pcsc.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/lector-windows-pcsc.spec.ts) `8/8` validando `generarVistaPreviaPdf` para `FIRMADO`, `PENDIENTE_FIRMA` y fallo de integridad).
  - Frontend: `npm --prefix frontend run build` (`FE_BUILD_EXIT=0`) y `npm --prefix frontend test -- --run tests/unit/pages/EditarMemorandoPlantillasRicardo.test.tsx tests/unit/pages/Bloque6a1SustentoAtencionInf.test.tsx` (`2/2` archivos, `4/4` PASS). `TMP_LEFTOVERS=0`.

### 97. Estampa PAdES Minimalista sin Bordes ni Fondo Coloreado y Descarga Directa en Visor Derecho (2026-12-05)
- **Hallazgo en ejecución viva (`MEMORANDO N.º 000004`, `3b76a23a-5c05-47db-af7f-1fc0ce7eb7a4`):**
  - El servidor Node (`PID 3864`) seguía corriendo desde `18:17:02` (anterior al cambio de `memorandos.service.ts` de las `18:27`), por lo que Vite HMR actualizó `PanelVistaPreviaA4` (`Sincronizada · 07:03:28 p. m.`) pero el backend vivo aún devolvió `obtenerPdfPreparado` en `/vista-previa-pdf` mientras `/pdf-firmado` sí entregó el firmado con estampa.
  - Además, el usuario solicitó un estilo visual más elegante para el sello: eliminar los recuadros de líneas rojas (exterior e interior del logo) y quitar el color de fondo rosado.
- **Cambios aplicados:**
  - **[memorandos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/memorandos.service.ts) y [PanelVistaPreviaA4.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelVistaPreviaA4.tsx):** `descargarPdfFirmado(id, signal)` acepta `AbortSignal`; cuando `estadoDocumento === 'FIRMADO' || estadoDocumento === 'EMITIDO'`, `PanelVistaPreviaA4` solicita directamente `/pdf-firmado` (con respaldo a `/vista-previa-pdf` solo ante `404`/`409` en actuaciones sin firma), asegurando actualización inmediata en el panel derecho al terminar de firmar.
  - **[padesEstampaVisual.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesEstampaVisual.util.ts):**
    - `construirScratchPdfEstampaFirma`: elimina por completo ambos bordes rectangulares (exterior y marco de logo) y sustituye el fondo rosado por blanco puro de papel (`rgb(1, 1, 1)`) sin color visible; calcula el ancho real del conjunto `[logo 45pt + separación 9.5pt + línea más ancha de metadatos]` y lo centra horizontal y verticalmente en `248 × 64 pt` encima del cargo institucional.
    - `dibujarRecuadroReservaFirmaDigitalPdf` repliega el recuadro punteado previo `+1 pt` hacia adentro (`246 × 62 pt`) y `detectarRectEstampaFirmaPdf` agrega Caso `1A` (`w - 2, h - 2`, conservando compatibilidad con `247 × 63`, `248 × 64`, `320 × 82` y línea `210 pt`), garantizando enmascaramiento 100 % limpio sin halos grises residuales.
- **Verificación tras la última edición (`2026-12-05`):**
  - Backend: `npm --prefix backend run build` (`BE_BUILD_EXIT=0`) y `npm --prefix backend run test:unit -- tests/unit/domains/docucore` (**25/25 archivos, 315/315 pruebas PASS**, `DOCUCORE_UNIT_EXIT=0`).
  - Frontend: `npm --prefix frontend run build` (`FE_BUILD_EXIT=0`) y `npm --prefix frontend test -- --run tests/unit/pages/EditarMemorandoPlantillasRicardo.test.tsx tests/unit/pages/Bloque6a1SustentoAtencionInf.test.tsx` (`2/2` archivos, `4/4` PASS).
  - Verificación visual vía PyMuPDF en página completa A4 y detalle ampliado (nombre normal y nombre largo de 2 líneas): firma minimalista centrada solo con logo IESTP "Suiza" + metadatos + `FIRMA DIGITAL` sin líneas ni tinte de fondo, cero halos del recuadro reservado previo y `TMP_LEFTOVERS=0`.

### 98. Escala Tipográfica del Sello PAdES Homologada al Memorando (`380 × 86 pt`) y Diagnóstico de `LABORATORIO_NO_OFICIAL` (2026-12-05)
- **Diagnóstico de bloqueo de emisión oficial (`LABORATORIO_NO_OFICIAL`):** Aunque el memorando fue firmado criptográficamente con DNIe físico real (`CN=ECEP-RENIEC CA Class 2 II`), [dnieFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.service.ts) (`CertificateIdentityExtractor.extraer`, línea 160) asigna `TEST_ONLY` mientras `process.env.DNIE_ROOT_CA_PEM` no esté configurado en el entorno; consecuentemente [padesVerifier.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesVerifier.service.ts) marca `esFirmaLaboratorio = true` y [memorandosEmision.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosEmision.service.ts) bloquea la emisión pública (`CVD` inactivo) por política fail-closed de laboratorio (junto con validación OCSP/CRL real).
- **Escalado tipográfico de la estampa visual ([padesEstampaVisual.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesEstampaVisual.util.ts) y [ricardoMemorandoPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/ricardoMemorandoPdf.helper.ts)):**
  - `ANCHO_ESTAMPA_FIRMA = 380` y `ALTO_ESTAMPA_FIRMA = 86` (dentro de `ANCHO_UTIL = 453.54 pt` A4), manteniendo estilo minimalista sin bordes ni tinte rosado y centrado automático sobre el cargo.
  - Escudo IESTP "Suiza" ampliado a `64 pt`; tipografía de metadatos homologada a la escala del memorando (`8.8 pt` etiquetas/DNI/Motivo/Fecha, `9.8 pt` negrita titular, `9.2 pt` negrita `FIRMA DIGITAL` debajo de la fecha y `9.2 pt` cargo debajo); en [ricardoMemorandoPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/ricardoMemorandoPdf.helper.ts) `asegurarEspacio` ajustado a `(esNsp ? 114 : 124) + (esBorrador ? 12 : 0)`.
  - `detectarRectEstampaFirmaPdf` cubre el nuevo hueco (`378 × 84` / `380 × 86`) y mantiene retrocompatibilidad centrada sobre cajas previas (`246×62`, `247×63`, `248×64`, `320×82` y línea `210 pt`).
- **Verificación tras la última edición (`2026-12-05`):**
  - `npm --prefix backend run build`: `BE_BUILD_EXIT=0`.
  - `npm --prefix backend run test:unit -- tests/unit/domains/docucore`: **25/25 archivos, 315/315 pruebas PASS** (`DOCUCORE_UNIT_EXIT=0`, incluyendo `plantillasRicardoVersionadas.spec.ts` `6/6` preservando 1 página en `MEMORANDO_NSP_A4_V1` y `lector-windows-pcsc.spec.ts` `8/8`).
  - Inspección visual vía PyMuPDF (A4 completa + detalle en nombre normal y 2 líneas): armonía tipográfica directa con `Atentamente,` y el cuerpo del memorando (`10.2 pt`), cero recortes y `TMP_LEFTOVERS=0`.

### 99. Compatibilidad Multi-DNIe Universal (v1.0/v2.0/v3.0, Cualquier Titular y Equipos Compartidos) (2026-12-05)
- **Objetivo (solicitud de validación docente):** Garantizar que el reconocimiento de tarjeta, extracción de identidad y firma criptográfica en Windows PC/SC funcionen para cualquier DNI electrónico peruano (`v1.0`, `v2.0` e `v3.0`, con DNIs que inicien en `0`, distintos perfiles AID/EF RENIEC/ECEP y cambios sucesivos de tarjeta física en una misma PC), preservando la regla de identidad al firmar memorandos.
- **Mejoras implementadas:**
  - **[lectorWindowsPcSc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/lectorWindowsPcSc.service.ts):**
    - Extraídos bloques compartidos `CSHARP_WINSCARD_COMMON` (`ConnectSharedWithRetry` con reintento ante `0x8010000B`/`0x80100068`, `DiscoverEfDirAids` sobre `2F 00`, `SelectAidFlexible` `00 A4 04 0C`/`04 00`, `ReadDerFile` con `P2=04` alternativo) y `PS_CERT_HELPERS` (`Get-SigdAidList`, `Get-SigdCertKeyInfo` leyendo `[X509KeyUsageExtension]`, `RSACng` con validación silenciosa `CngKey.Open(..., Silent)` y `RSACryptoServiceProvider` CSP para tarjetas antiguas v1/v2).
    - **Sondeo y Preflight multi-AID / multi-EF (`SCRIPT_PROBE_WINSCARD` y `SCRIPT_SIGN_WINDOWS_KSP`):** prueba AIDs IAS-ECC (`E8 28 BD 08 0F D2 50 47 65 6E 65 72 69 63`), PKCS#15 (`A0 00 00 00 63 50 4B 43 53 2D 31 35`), eSign y los descubiertos dinámicamente en `EF.DIR`; explora EFs `001D/001C`, `B001/B002` y `1101/1102`; descarta certificados exclusivos de cifrado (`CIF` / `KeyEncipherment`/`DataEncipherment` sin `NonRepudiation`/`DigitalSignature`) y prioriza certificados vigentes de firma (`NonRepudiation` o alias `FIR`/`FA`) aun si el `CN` omite literalmente `FIR`.
    - **Aislamiento frente a caché de otro titular en `CurrentUser\My`:** el flujo de firma realiza preflight directo en el chip físico primero (con reintento breve de hasta `4 × 350 ms` para esperar a `CertPropSvc` cuando una tarjeta nueva con Minidriver aún se está propagando en Windows) y bloquea seleccionar certificados cacheados cuya clave no responda silenciosamente al hardware insertado.
    - **Cadena CA completa y extracción RDN segura:** usa `X509Chain` (`RevocationMode.NoCheck`) además de los EFs `0018/0019/001A`; `extraerCampoRdnSubject` y `extraerDniYNombreDeSubject` soportan `SN`/`SURNAME`/`2.5.4.4`, `G`/`GN`/`GIVENNAME`/`2.5.4.42`, `SERIALNUMBER`/`2.5.4.5` con prefijos `DNI:`, `PNOPE-` e `IDCPE-`, valores entrecomillados, DNIs de `8` dígitos con cero inicial, sin confundir `S=` (`StateOrProvinceName`, ej. `Coronel Portillo-Ucayali`) con apellidos ni truncar nombres que contengan subcadenas como `FA`/`AUT`/`CIF`.
  - **[dnieFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.service.ts):** `CertificateIdentityExtractor.extraer` unificado con prefijos `DNI`/`PNOPE`/`IDCPE` en `serialNumber`/`OID.2.5.4.5`/`2.5.4.5` y respaldo `SN`/`SURNAME`/`2.5.4.4` + `G`/`GN`/`GIVENNAME`/`2.5.4.42` cuando `CN` no aporta el nombre.
  - **[LectorDnieBit4idModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/firma/LectorDnieBit4idModal.tsx):** `limpiarCacheHistoricaLectorDnie()` depura cualquier clave histórica `sigd_dnie_perfil_*` en `localStorage` en lugar de un único DNI fijo.
- **Regla de seguridad preservada:** `estado-lector`, `leer-tarjeta` y `prueba-criptografica` inspeccionan y prueban cualquier DNIe insertado; en cambio, **firmar un memorando** ([memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts)) continúa exigiendo que el DNI del chip coincida con el `id_documento` del usuario autenticado en SIGD (`IDENTIDAD_NO_COINCIDE`).
- **Verificación tras la última edición (`2026-12-05`):**
  - Backend: `npm run build` (`BE_BUILD_EXIT=0`) y `npm run test:unit -- tests/unit/domains/docucore` (**25/25 archivos, 317/317 pruebas PASS** en [lector-windows-pcsc.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/lector-windows-pcsc.spec.ts) `10/10` y resto de suites).
  - Frontend: `tsc --noEmit && vite build` PASS y `vitest run --run tests/unit/pages/EditarMemorandoPlantillasRicardo.test.tsx tests/unit/pages/Bloque6a1SustentoAtencionInf.test.tsx` (`2/2` archivos, `4/4` PASS).
  - Validación en hardware real y AST: `consultarEstadoLectorWindows()` (`CERTIFICADO_VALIDO` sobre `BIT4ID miniLector EVO v2 0`), `leerTarjetaDnieWindows()` (`ok: true`, chip IAS-ECC `winscard.dll`) y compilación AST PowerShell + `Add-Type` C# de `SCRIPT_SIGN_WINDOWS_KSP` (`AST_AND_CSHARP_OK`, `0` archivos temporales residuales de hoy).

### 100. Modo Temporal Multi-DNIe para Demostración en Laboratorio Local (`LAB_ALLOW_ANY_DNIE=true`) (2026-12-05)
- **Contexto:** Solicitud directa docente ("que cualquiera dni pueda firmar de momento para que él lo use") dentro del laboratorio aislado (`SIGD_LAB_MODE=true`), manteniendo intacto el bloqueo estricto `IDENTIDAD_NO_COINCIDE` por defecto y en producción.
- **Implementación controlada:**
  - **[dnieFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.service.ts):** exporta `esModoLabCualquierDniHabilitado(entorno)` que devuelve `true` únicamente si `SIGD_LAB_MODE === 'true' && LAB_ALLOW_ANY_DNIE === 'true'` y ni `entorno`/`NODE_ENV` ni `APP_ENV` son `'production'`. También respeta esa política en `verificarYRegistrarFirmaDnie`.
  - **[padesVerifier.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesVerifier.service.ts):** `verificarPdfFirmado` agrega `omitirCoincidenciaDni?: boolean`, doblemente compuertado por `esModoLabCualquierDniHabilitado(entorno)` para extraer e informar siempre la identidad real del chip (`dniTitularCertificado`, `nombreTitularCertificado`) verificando PKCS#7, `/ByteRange`, vigencia y `DnieTrustStore`, sin permitir omisión en producción.
  - **[memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts) y [dnieFirma.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.router.ts):** aplican `esModoLabCualquierDniHabilitado()` en `firmarLocalPadesMemorando`, `registrarFirmaPdfMemorando` (auditando en `bitacora_auditoria` los campos `firmante_dni_certificado`, `usuario_sesion_dni` y `modo_lab_cualquier_dnie`), `obtenerEstadoMecanismoFirma` (aviso visible en UI) y `POST /api/v1/firma/dnie/bridge/firmar`; el sello visual PDF y la evidencia WORM (`sigd_doc.firma_documento_interno`) registran el nombre y DNI reales de la tarjeta que firmó.
  - **[.env.lab](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/.env.lab) y [.env.lab.example](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/.env.lab.example):** habilitado `LAB_ALLOW_ANY_DNIE=true` temporalmente solo en `backend/.env.lab` (`LAB_ALLOW_ANY_DNIE=false` documentado en `.env.lab.example`); desactivar regresando a `LAB_ALLOW_ANY_DNIE=false` al concluir la demostración.
- **Verificación tras la última edición (`2026-12-05`):**
  - Backend: `tsc -p tsconfig.build.json` (`0`), `tests/unit/domains/docucore` (**25/25 archivos, 318/318 pruebas PASS**, incluyendo prueba nueva en [lector-windows-pcsc.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/lector-windows-pcsc.spec.ts) `11/11`) y `cargarYValidarEntornoLab({ exigirPuertosLab: true })` (`LAB_ALLOW_ANY_DNIE="true"`, `habilitadoLab: true`, `bloqueadoProd: true`).
  - Frontend: `tsc --noEmit && vite build` PASS y `vitest run` (`2/2` archivos, `4/4` PASS).

### 101. Fase 1: Línea Sobria IESTP "Suiza" Unificada (MEM/OFI), Fix `409` en Oficios y Limpieza de Textos Sueltos UI (2026-12-05)
- **Causa raíz de error `409` en Vista Previa de Oficios Emitidos:** [client.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/api/client.ts) convierte `AxiosError` en `ApiHttpError` exponiendo `.status` en la raíz en vez de `.response?.status`; por ello [PanelVistaPreviaA4.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelVistaPreviaA4.tsx) no activaba su respaldo `404`/`409` tras intentar `/pdf-firmado` sobre Oficios emitidos sin firma PAdES.
- **Unificación PDF — Línea Sobria IESTP "Suiza" (Fase 1 `MEM` y `OFI`):**
  - **[institucionalPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/institucionalPdf.helper.ts):** extrae helpers compartidos `LEMA_OFICIAL_INST_2026`, `dibujarCabeceraSobriaInstitucionalPdf` (fondo blanco, escudo a la izquierda, membrete institucional centrado, lema y doble línea horizontal negra) y `dibujarPieSobrioInstitucionalPdf`.
  - **[memorandoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoPdf.service.ts) y [ricardoMemorandoPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/ricardoMemorandoPdf.helper.ts):** todo `MEM` (`MEMORANDO_A4_V1`, `MEMORANDO_A4_V2` y `MEMORANDO_NSP_A4_V1`) renderiza ahora bajo el diseño limpio unificado (`25 mm` de márgenes, sin caja azul sólida ni franja roja superior), conservando trazabilidad de creador (`MEMORANDO_A4_V1 v1`, etc.) y compatibilidad PAdES visual (`dibujarRecuadroReservaFirmaDigitalPdf`).
  - **[oficioPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/oficioPdf.helper.ts):** unificado a márgenes de `25 mm` (`70.87 pt`), dirección institucional correcta (`INSTITUCION_DIRECCION`), cabecera y pie compartidos de doble línea, firma sobria centrada sin recuadro pesado ni etiquetas técnicas (`[EMISIÓN SINTÉTICA SIGD_LAB...]`), sin franja gris superior `PLANTILLA OFICIO_A4_V1`, con marca diagonal discreta y trazabilidad en el pie.
- **Simplificación UI y corrección `409`:**
  - **[politicasDocumentales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/politicasDocumentales.service.ts) y [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx):** eliminadas etiquetas `"Formato Ricardo"`, `"[Lab · Revisión]"`, `"Plantilla y política tipológica"`, duplicado visual de `MEMORANDO_A4_V2` en el selector (dejando `Memorando General` y `Memorando de Inasistencia (NSP)`), compactados `Redactor` y `Firmante autorizado`, y trasladados `SHA-256`, código de plantilla, política y tipos en diseño al acordeón colapsable `<details data-testid="acordeon-detalles-tecnicos-doc">`.
  - **[PanelVistaPreviaA4.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelVistaPreviaA4.tsx) y [ModalVistaPreviaPdf.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/ModalVistaPreviaPdf.tsx):** lee `errHttp?.status ?? errHttp?.response?.status` y prop `esFirmadoPades` (`Boolean(sha256_firmado)`) evitando llamadas fallidas `409` en Oficios y consolidaciones sin firma; cabecera simplificada a `Vista Previa A4`.
  - **[PanelOficioInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelOficioInstitucional.tsx):** simplificado a `Gestión del Oficio`, botones limpios (`Descargar PDF`, `Preparar y Numerar`, `Emitir Oficio`) y acordeón colapsable `Detalles técnicos y trazabilidad` (con historial y avisos de laboratorio).
- **Verificación tras la última edición (`2026-12-05`):**
  - Backend: `tsc -p tsconfig.build.json` (`0`), `tests/unit/domains/docucore` (**25/25 archivos, 318/318 pruebas PASS**) e inspección visual PNG vía PyMuPDF (`preview_mem_v1_borrador.png`, `preview_mem_v1_firmado.png`, `preview_ofi_v1_emitido.png`).
  - Frontend: `tsc --noEmit && vite build` (`0`), suites documentales (`EditarMemorandoPlantillasRicardo`, `Bloque5b1OficiosInstitucionales`, `Bloque5b2ConstanciasInstitucionales`, `Bloque5b3ResolucionesFase2a`, `Bloque5b3Fase2b1Puente`, `Bloque5b3Fase2b2aEvidencia`, `Bloque6a1SustentoAtencionInf`) **7/7 archivos, 13/13 pruebas PASS**. (En la corrida global de `tests/unit/pages`: `61/63` PASS; 2 fallos preexistentes ajenos en `Bloque6a3IntegridadTrazabilidad.test.tsx` y `CatalogoTupaPage.test.tsx`).
- **Pendiente Fase 2 (cuando el usuario confirme):** unificar estética sobria IESTP Suiza y simplificar UI/acordeones en `RES` (`resolucionPdf.helper.ts`, `PanelResolucionInstitucional.tsx`), `CONST` (`constanciaPdf.helper.ts`, `PanelConstanciaInstitucional.tsx`), `INF` (`informePdf.helper.ts`, `PanelInformeTecnico.tsx`), `CERT_ESTUDIOS` y `REQ`.

### 102. Soporte Nativo PC/SC para DNIe IDEMIA "EID PE" (2025/2026) con Applet Anidado + PKCS#15 (`ATR 3B-DF-96-...UixT`) (2026-12-05)
- **Diagnóstico de hardware en segundo DNIe físico (`ORMEÑO PIZANGO GINA ELIZABETH`, DNI `40875440`):**
  - El ATR `3B-DF-96-00-81-31-FE-45-80-73-84-21-E0-55-69-78-54-00-01-83-07-90-00-F1` (`EID PE` IDEMIA emitido `2025-05-20`, certificados `2026-01-16..2030-01-15`) no coincide con ninguna entrada `ATR`/`ATRMask` del registro de Windows (`Calais\SmartCards`), por lo que `CertPropSvc` no pobla certificados en `CurrentUser\My`.
  - A diferencia del DNIe `ChipDoc` anterior (`3B-DC-...`), bajo MF (`3F00`) no existe `2F00`; la aplicación raíz es `A000000077030C60000000FE00000500`, dentro de la cual reside `EF.DIR` (`2F00`, legible vía `00 A4 02 0C`) apuntando al ADF hijo `E828BD080FD25047656E65726963` (`Generic PKI Application`, ruta `3F00ADF1`), estructurado bajo PKCS#15 (`EF 5031` ODF -> `5032` TokenInfo con `algRef=0x40` para `sha256WithRSAEncryption`, `7001` AODF con `PIN 03` -> `pinRef=0x03`, `7002` PrKDF con `keyRef=0x82`/`0x02`, `7005` CDF con `CE81`/`CE82`/`CE83`, y `7015` TrustedCDF con `CD01`/`CD02`/`CD03`).
  - Adicionalmente, el lector `BIT4ID miniLector EVO v2 0` sobre T=1 limita respuestas `READ BINARY` a `231` bytes por trama aun con `Le=00`/`F0` y `sw=9000`; la condición anterior `chunk.Length < want` cortaba la lectura tras `462` bytes en certificados X.509 de `2330`/`2387` bytes.
- **Implementación en [lectorWindowsPcSc.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/lectorWindowsPcSc.service.ts):**
  - `ReadBinaryRaw(..., stopAtDerEnd)` lee en streaming con `Le=00`/`rem` hasta `6282`/`6B00` o hasta completar exactamente la longitud ASN.1 `DER` cuando `stopAtDerEnd=true` (`ReadDerFile`), probando `00 A4 02 0C` antes de `00 0C`/`02 04` verificando realmente `READ BINARY`.
  - `SelectAidPath`, `ParseTlv`, `DiscoverPkcs15InCurrentDf` y `DiscoverCardCertificates` en `CSHARP_WINSCARD_COMMON` (reutilizados sin duplicación por `SCRIPT_PROBE_WINSCARD` y `SCRIPT_SIGN_WINDOWS_KSP` junto con `Convert-SigdDiscoveryToItems`): preservan lectura rápida clásica (`001D/001C`, `B001/B002`, `1101/1102`) para `ChipDoc`/DNIe v1-v3 e incorporan exploración recursiva de AIDs contenedor (`A000000077030C60000000FE00000500`) + lectura dinámica PKCS#15 (`5031/5032/AODF/PrKDF/CDF/TrustedCDF`), reseleccionando la ruta AID completa tras probar archivos clásicos para evitar pérdida de DF.
  - `SCRIPT_SIGN_WINDOWS_KSP`: soporta rutas AID multinivel (`AidPath`), longitud PIN `4..12` con relleno seguro `8`/`12` solo ante `0x6700`, `pinRef` y `algRef` dinámicos (`0x03` y `0x40` para `EID PE`; `0x81` y `0x42` para `ChipDoc`), y matriz deduplicada de firma `MSE:SET` + `PSO:CDS` verificada criptográficamente con `$rsaPub.VerifyHash`.
- **Verificación tras la última edición (`2026-12-05`):**
  - Hardware frío tras `SCardDisconnect(h, 2)` (`SCARD_UNPOWER_CARD`) sobre DNIe ATR `3B-DF-96-...`: `COLD_EF_DIR=0`, `ITEMS=2` (`ORMEÑO PIZANGO GINA ELIZABETH · DNI 40875440`, `FIR` `CE82` priorizado + `AUT` `CE81`), `CA=3`, `AidPath=A000...0500 -> E828...6963`, `KeyRef=02`, `LocalKeyRef=82`, `PinRef=03`, `AlgRef=40`, `PIN_CTR_SW=63C5`, `INIT_MSE_SW=9000`.
  - Lectura completa `consultarEstadoLectorWindows()` (`CERTIFICADO_VALIDO`) y `leerTarjetaDnieWindows()` (`ok: true`, `cuiCompleto: "40875440-8"`).
  - Compilación PS AST + C# `Add-Type` (`PROBE_AST_AND_CSHARP_OK`, `SIGN_AST_AND_CSHARP_OK`), `backend` `tsc` (`0`) y `tests/unit/domains/docucore` (**25/25 archivos, 318/318 pruebas PASS**).

### 103. Habilitación de Gmail en Lab, Rediseño FUT IESTP y Unificación Completa Línea Sobria PDF (2026-12-06)
- **Corrección Gmail / SMTP Unificado:**
  - **[smtp.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/notifications/smtp.service.ts):** `leerConfiguracionSmtp()` ahora lee `SMTP_PASSWORD ?? SMTP_PASS`, elimina espacios internos únicamente cuando `host.includes('gmail.com')`, y exige `user` y `password` no vacíos para Gmail (manteniendo envío local sin credenciales para Mailpit).
  - **[notificador-institucional.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/email/notificador-institucional.service.ts):** eliminada la implementación duplicada de socket TCP (`enviarViaSmtpSocket`), delegado el canal SMTP a `SmtpService`, corregido `obtenerEstadoConfiguracion()` para reconocer `SMTP_PASSWORD` vía `leerConfiguracionSmtp()`, retirado el respaldo fijo `arevalovillacortar@gmail.com`, y corregido `enviarCorreo()` para retornar `entregadoSmtp` real en lugar de `true` incondicional.
  - **[consultaPublica.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/consultaPublica.service.ts):** unificado `canalCorreoVerificable = smtpEstaConfigurado()`.
  - **[labIsolationGuard.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/lab/labIsolationGuard.ts), [.env.lab.example](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/.env.lab.example) y [.env.lab](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/.env.lab):** soporte opt-in `LAB_ALLOW_REAL_GMAIL=true` únicamente cuando `SIGD_LAB_MODE=true` y `NODE_ENV !== 'production'`, restringido estrictamente a `smtp.gmail.com` (`465` con `SMTP_SECURE=true`, o `587`) con credenciales presentes. Probado en vivo (`SmtpService.verificarConexion() -> { configured: true, ok: true }` y `POST /api/v1/tramites/contacto/correo/solicitar-codigo -> estadoEnvio: "ACEPTADO_SMTP"`).
- **Rediseño FUT y Helper Compartido Frontend (`Línea Sobria Unificada IESTP Suiza`):**
  - **[suizaPdfLayout.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/suizaPdfLayout.helper.ts):** módulo compartido frontend con `sanitizarWinAnsi`, `obtenerLogoSuizaPngBytes`, `embeberLogoSuizaPdf`, `envolverLineasPdf`, `dibujarCabeceraSobriaSuizaPdf`, `dibujarPieSobrioSuizaPdf`, `serializarPdfConHash`, `formatearFechaLargaPe` y `formatearFechaHoraPe`.
  - **[generarFutDigital.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/generarFutDigital.ts), [MesaPartesDigitalPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx), [CargoDigitalModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/tramite/CargoDigitalModal.tsx) y [VentanillaPresencialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/VentanillaPresencialPage.tsx):** rediseño completo del FUT en secciones I–VII (membrete institucional sobrio sin marco doble ni barra tricolor ni banner azul, recuadro de Mesa de Partes, datos personales y académicos IESTP, anexos numerados con folios, paginación automática). En `modoCanal: 'VIRTUAL'` omite trazos de firma falsos y muestra bloque de *Acreditación Electrónica*; en `modoCanal: 'PRESENCIAL'` genera línea de firma manuscrita y casilla de *Huella digital*. Conectado en confirmación de Mesa Digital (corregida lectura a `fechaRadicacionLegal`) y modal de Ventanilla Presencial (`Descargar FUT (PDF)`).
- **Unificación TramiCore / IdentiCore / Flujo Interno y DocuCore Fase 2:**
  - **[institucionalPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/institucionalPdf.helper.ts) y [proveidoDerivacionPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/proveidoDerivacionPdf.helper.ts):** `A4InstitutionalDocBuilder` actualizado a cabecera y secciones sobrias sobre fondo blanco (sin bloque sólido `COLOR_NAVY`), impactando uniformemente `Cargo Digital`, `Ticket de Recojo`, `Cédula de Acuse`, `Proveído de Derivación`, `Acuse Electrónico` y `Constancia de Anexo/Atención`; añadido `cuerpoYaTerminaConDespedida()`.
  - **[generarBoletaPagoA5Pdf.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/generarBoletaPagoA5Pdf.ts) y [generarPdfRequisitoSuiza.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/generarPdfRequisitoSuiza.ts):** refactorizados a `Línea Sobria Unificada` reusando `suizaPdfLayout.helper.ts`, retirados marcos dobles, franjas tricolor, rellenos azules, rúbrica caligráfica falsa y placeholders fijos (`NATALIA VILLACORTA` / `ROBERTO CARLOS VELA RÍOS`).
  - **[memorandoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandoPdf.service.ts), [ricardoMemorandoPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/ricardoMemorandoPdf.helper.ts), [oficioPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/oficioPdf.helper.ts), [constanciaPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/constanciaPdf.helper.ts), [certificadoEstudiosPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudiosPdf.service.ts), [informePdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/informePdf.helper.ts), [requerimientoInternoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientoInternoPdf.service.ts):** Memorando V1 alineado a cabecera blanca sobria sin banda `COLOR_NAVY`; evitado `"Atentamente,"` duplicado mediante `cuerpoYaTerminaConDespedida()` (verificado `ATENTAMENTE_COUNT_V1=1` y `ATENTAMENTE_COUNT_V2=1`); unificadas cabeceras/tarjetas sobrias en Constancia, Certificado de Estudios, Informe Técnico y Requerimiento Interno.
  - **[EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx):** colapsadas las explicaciones técnicas del lector DNIe/PIN/PAdES en `<details>` y compactado el aviso de emisión en laboratorio.
- **Verificación tras la última edición (`2026-12-06`):**
  - Backend: `npm run build` (`tsc -p tsconfig.build.json`) PASS; suite unitaria acotada (`labIsolationGuard.test.ts`, `notificador-institucional.spec.ts`, `tests/unit/domains/docucore`, `tests/unit/domains/tramicore`) **55/55 archivos, 632 passed | 2 skipped** (en la corrida completa previa `npm run test:unit` fallaron 3 archivos preexistentes de `rutadoc` ajenos a PDF/SMTP: `lecturas.spec.ts`, `workflow-derivaciones-5g.spec.ts`, `bloque6a4-observaciones-devoluciones.spec.ts`).
  - Frontend: `npm run build` (`tsc --noEmit && vite build`) PASS; suite unitaria/integración acotada (**11/11 archivos, 33/33 pruebas PASS**, incluyendo `generarFutDigital.test.ts`, `generarBoletaPagoA5Pdf.test.ts` y `generarPdfRequisitoSuiza.test.ts`). (En la corrida global previa `npm test` fallaron 4 archivos preexistentes no tocados: `rutadoc-g6-04.test.tsx`, `AccionesModales.test.tsx`, `Bloque6a3IntegridadTrazabilidad.test.tsx`, `CatalogoTupaPage.test.tsx`).
  - Inspección visual PNG (PyMuPDF): verificados `fut_virtual_p1.png`, `fut_presencial_p1.png`, `s4_boleta_a5_p1.png`, `s4_requisito_suiza_p1.png`, `s4_cargo_digital_p1.png`, `s4_ticket_recojo_p1.png`, `s4_cedula_acuse_p1.png`, `s4_proveido_p1.png`, `s4_acuse_recepcion_p1.png`, `s5_memorando_v1_p1.png`, `s5_memorando_v2_p1.png`, `s5_constancia_p1.png`, `s5_certificado_p1.png`, `s5_requerimiento_p1.png`, `s5_resolucion_p1.png`.

### 104. Homologación TUPA M81, Simplificación de Mesa de Partes Digital, FUT en Servidor y Paquete Completo por Correo (2026-12-06)
- **Migración incremental TUPA (`sigd_lab`):**
  - **[81_sigd_lab_homologacion_criterio_tupa_y_dni.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/81_sigd_lab_homologacion_criterio_tupa_y_dni.sql)** (y rollback **[81_sigd_lab_homologacion_criterio_tupa_y_dni.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/81_sigd_lab_homologacion_criterio_tupa_y_dni.rollback.sql)**): aplicada con checksum en `public.sigd_migraciones`; desactiva requisitos redundantes `"Solicitud en FUT"` (`p5-fila-21`, `p6-fila-02`), homologa los requisitos vigentes de `TUPA-2026` a `'HOMOLOGADO'` e incorpora `'Copia simple de DNI (anverso y reverso en un solo PDF)'` (`REQ_COPIA_DNI_AMBAS_CARAS`, `obligatorio = false`) en los procedimientos radicables (`genera_expediente = true`, incluido *Certificado de Estudios Superiores (6 Semestres)* `p4-fila-06`).
- **Simplificación UI Paso 3 y Paso 4 ([MesaPartesDigitalPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx)):**
  - Retirados los avisos internos de `"HOMOLOGACIÓN TUPA PENDIENTE"`, `"Opcional · Pendiente validación TUPA"` y `"Validación documental sujeta a homologación institucional TUPA"`, simplificada la caja financiera (`Derecho de Trámite en Tesorería` con tarifa y aviso breve sobre boleta tras el pago) y mostrada en confirmación la unidad y responsable asignado al trámite.
  - Actualizados **[MesaPartesDocumentosRequisitos.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/MesaPartesDocumentosRequisitos.test.tsx)** y **[MesaPartesAdjuntosCondicionales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/MesaPartesAdjuntosCondicionales.test.tsx)**.
- **FUT en servidor, Orden de Cargo con responsable y envío múltiple de PDFs por correo:**
  - **[futPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/futPdf.helper.ts):** genera el `FUT_{CUT}.pdf` oficial en formato A4 sobrio unificado con datos del solicitante, programa de estudios, unidad responsable y encargado, lista de anexos y acreditación electrónica.
  - **[mesaPartesDigital.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/mesaPartesDigital.service.ts):** resuelve `unidad_responsable_id` y el encargado activo en `sigd_org.usuario_rol`/`rol_sistema`/`persona_natural` (retirando `[LABORATORIO]` vía `limpiarEtiquetaLab`), lo estampa en el Cargo PDF y en `ResultadoMesaPartesDigital` (`areaResponsableNombre`, `responsableTramite`), guarda `FUT_{CUT}.pdf` en MinIO y `sigd_doc.documento_adjunto` y publica `fut_s3_*` + `adjuntos_s3` en `ExpedienteRadicado`.
  - **[institucionalPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/institucionalPdf.helper.ts) y [documento-storage.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/storage/documento-storage.service.ts):** agregado modo `compact` a `drawKeyValueTable` y filas `Área responsable del trámite` + `Responsable asignado` en `generarCargoPdf`, manteniendo el Cargo Oficial completo con QR en 1 sola página A4.
  - **[entregaExterna.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts) y [despachador-notificaciones.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts):** `enviarCorreoAvisoProcesal` admite múltiples adjuntos `adjuntosS3` con tope seguro de `18 MB` crudos (bajo el límite Gmail de 25 MB MIME) y `CARGO_RADICACION` adjunta en orden `FUT + Cargo Oficial + PDFs subidos`, indicando claramente área y responsable asignado con escape HTML.
- **Verificación tras la última edición (`2026-12-06`):**
  - Servidores de laboratorio activos (`http://127.0.0.1:3001/health -> ok`, `http://localhost:5174 -> 200`); radicación E2E en vivo (`EXP-2026-000047`, `CARGO-815CFDE9`) confirmó `estado_envio = ACEPTADO_SMTP` vía `smtp.gmail.com:465` (`sistemaestudiantil01@gmail.com`) con los 3 PDFs (`DNI_Anverso_Reverso_Lucia.pdf`, `Cargo_Mesa_Digital_EXP-2026-000047.pdf`, `FUT_EXP-2026-000047.pdf`).
  - Backend: `fut-cargo-email-adjuntos.spec.ts` + `fase2-mesa-partes-vinculacion.spec.ts` + `tupaRequisitos-5f.spec.ts` (**3/3 archivos, 44/44 passed**); integración `sigd_lab` `mesa-partes-adjuntos-condicionales.isolated.test.ts` (**5/5 passed**).
  - Frontend: `MesaPartes*.test.tsx` (**4/4 archivos, 21/21 passed**) + verificación visual real en Chrome/WebView (`http://localhost:5174/mesa-partes`).

### 105. Catálogo TUPA Completo (72 Procedimientos) Categorizado en Mesa de Partes Digital y Habilitación M82 (2026-12-06)
- **Migración incremental M82 (`sigd_lab`):**
  - **[82_sigd_lab_habilitacion_5_procedimientos_y_completo_72.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/82_sigd_lab_habilitacion_5_procedimientos_y_completo_72.sql)** (y rollback **[82_sigd_lab_habilitacion_5_procedimientos_y_completo_72.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/82_sigd_lab_habilitacion_5_procedimientos_y_completo_72.rollback.sql)**): aplicada en `sigd_lab` (`public.sigd_migraciones`, SHA-256 `af0058e5f12ee14fb85cd72ae7a225a02027c25cb0191226cc7a7ed162891d8a`); habilita los 5 procedimientos antes pendientes (`p4-fila-16`, `p5-fila-05`, `p5-fila-08`, `p6-fila-02`, `p6-fila-03`) a `'PROCEDIMIENTO_APROBADO'` (`genera_expediente = true`), con requisito opcional de DNI digital, elevando los radicables en vivo a **23** (`23 + 17 + 9 + 9 + 9 + 5 = 72`).
  - **[programaEstudiosTupa.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/programaEstudiosTupa.helper.ts) y [procedimientoTupa.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/types/procedimientoTupa.ts):** eximen a `p6-fila-03` de exigir `programaEstudios`.
- **Exposición completa 72 en Backend & Adaptador Frontend:**
  - **[tupaVersion.repository.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tupaVersion.repository.ts) y [tramites.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.controller.ts):** `GET /api/v1/tramites/tupa?publico=true&incluirInternos=true` expone los **72** procedimientos vigentes (incluyendo `ACTUACION_INTERNA` y `unidadResponsableNombre`), preservando intacto el contrato de `?aprobados=true` y `?publico=true` y rechazando consultas sin parámetro público ni sesión (`403`).
  - **[procedimientoTupa.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/types/procedimientoTupa.ts) y [procedimientosTupa.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/procedimientosTupa.service.ts):** `obtenerCatalogoProcedimientosTupa(signal, { completo72: true })` solicita el catálogo completo y preserva `estadoValidacion` (`APROBADO` / `PENDIENTE_VALIDACION`), `modalidadAtencion`, `canalAtencion`, `motivoNoHabilitado`, `plazo` y `unidadResponsableNombre`.
- **Paso 2 Categorizado y Modal Prellenado en Mesa de Partes Digital:**
  - **[TupaDynamicFormModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/tramite/TupaDynamicFormModal.tsx):** sincronización en vivo con `solicitanteInicial` al abrir (limpiando anexos previos) y guarda por primitivos de usuario (`correoUsuario`, `documentoUsuario`) evitando bucles de re-render con mocks simplificados de `authStore`.
  - **[MesaPartesDigitalPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx):** muestra los **72** procedimientos con chips de categoría y conteo (`Todos (72)`, `Trámites Documentarios (23)`, `Servicios Académicos (17)`, `Alquileres y Servicios (9)`, `Venta de Productos (9)`, `Pagos Directos en Caja (9)`, `Gestión Interna Académica (5)`), buscador insensible a tildes reutilizando `normalizarParaBusqueda`, enrutamiento diferenciado por modalidad (Paso 3 CUT, `TupaDynamicFormModal` prellenado para servicios/bienes o aviso presencial/interno deshabilitando Paso 3), plazo dinámico en Paso 2/3 y montaje condicional del modal dinámico.
- **Verificación tras la última edición (`2026-12-06`):**
  - Backend: `npm run build` (`tsc`) `0`; `tests/unit/domains/tramicore` + `tests/unit/domains/docucore` (**54/54 archivos PASS, 624 passed | 2 skipped en `cut.spec.ts`**, incluyendo `tupa-consulta-publica.spec.ts` y `programa-estudios-tupa.spec.ts`); API en vivo `http://127.0.0.1:3001/api/v1/tramites/tupa?publico=true&incluirInternos=true` verificada con **72** procedimientos.
  - Frontend: `npm run build` (`tsc --noEmit && vite build`) `0`; suites de Mesa de Partes y TUPA (**8 archivos PASS | 1 skipped `tramiteTupaLive.test.tsx`, 45 passed | 1 skipped**, incluyendo el nuevo **[MesaPartesCatalogo72Categorias.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/MesaPartesCatalogo72Categorias.test.tsx)**).
  - Navegador en vivo (`http://localhost:5174/mesa-partes`): comprobados los 6 chips + `Todos (72)`, búsqueda `"ingles"`, modal `VENTA_BIEN` prellenado con datos de Paso 1, bloqueo limpio de Paso 3 para `Pagos Directos en Caja` / `Gestión Interna Académica` y avance a Paso 3 de `p6-fila-02` (`Plazo: Hasta 10 días hábiles`) sin errores de consola ni red.

### 106. Áreas de Productos Forestal/Agropecuaria (M83) y Sello Digital de Cargo/Pago Unificado en el Mismo FUT (Opción A) (2026-12-06)
- **Sincronización de áreas en `sigd_doc.tupa_procedimiento` (`sigd_lab`):**
  - **[83_sigd_lab_areas_productos_forestal_agropecuaria.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/83_sigd_lab_areas_productos_forestal_agropecuaria.sql)** (y rollback **[83_sigd_lab_areas_productos_forestal_agropecuaria.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/83_sigd_lab_areas_productos_forestal_agropecuaria.rollback.sql)**): aplicada en `sigd_lab` (`public.sigd_migraciones`, SHA-256 `f273f7c573826fb3cb544df6ed59a29776947d9401771e787f9c1c4085d74bc8`); asigna `COORD_MFOR` (`Coordinación de Manejo Forestal`) a `p2-fila-09` (*Venta de Mangos*) y `COORD_PAGR` (`Coordinación de Producción Agropecuaria`) a `p2-fila-10` y `p3-fila-01..07` (*Patos, Porcinos y Vacuno*).
- **FUT Unificado con Sello Digital de Cargo + Sello Digital de Pago Verificado (Opción A):**
  - **[futPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/futPdf.helper.ts):** recuadro superior derecho convertido en **Sello Digital de Cargo** (`CARGO DE RECEPCIÓN · MESA DE PARTES`, `CUT`, `CARGO`, `FECHA`, `ÁREA`, QR de seguimiento y franja inferior de estado de pago con coordenadas persistidas en `SIGD_FUT_PAY_STAMP:`); exporta `estamparSelloPagoVerificadoEnFutPdf()` para sobreestampar el sello verde `SELLO DIGITAL TESORERÍA · PAGO VERIFICADO` sobre esa misma franja sin regenerar el formulario ni requerir impresión/escaneo.
  - **[mesaPartesDigital.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/mesaPartesDigital.service.ts):** genera y almacena un único archivo **`FUT_CARGO_${cut}.pdf`** en MinIO/`sigd_doc.documento_adjunto` (unificando `cargo_s3_key` y `fut_s3_key` en el outbox `ExpedienteRadicado`; `generarCargoPdf` se mantiene intacto para Ventanilla Presencial).
  - **[entregaExterna.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts) y [despachador-notificaciones.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts):** `DestinoEmail` deduplica adjuntos cuando `cargo_s3_key === fut_s3_key` en `ExpedienteRadicado`, e implementa el manejo de `PAGO_CONFIRMADO` descargando el FUT existente (`obtenerBufferPdfS3`), estampando la boleta vía `estamparSelloPagoVerificadoEnFutPdf`, guardando la nueva versión inmutable `FUT_CARGO_PAGADO_${cut}.pdf` en MinIO/`documento_adjunto` y remitiéndola por correo (`tipoCorreo: 'CARGO_RADICACION'`).
  - **[generarFutDigital.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/generarFutDigital.ts) y [MesaPartesDigitalPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx):** alineada la descarga local (`FUT_CARGO_${cut}.pdf`) con el sello superior derecho para canal virtual.
- **Verificación tras la última edición (`2026-12-06`):**
  - Backend: `npm run build` (`tsc`) `0`; `tests/unit/domains/tramicore` + `tests/unit/domains/docucore` (**54/54 archivos PASS, 626 passed | 2 skipped en `cut.spec.ts`**, incluyendo **[fut-cargo-email-adjuntos.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/tramicore/fut-cargo-email-adjuntos.spec.ts)** `6/6`).
  - Frontend: `npm run build` (`tsc --noEmit && vite build`) `0`; suites de Mesa de Partes + FUT (**6/6 archivos PASS, 28/28**, incluyendo `generarFutDigital.test.ts` `3/3`).
  - Inspección visual PNG (PyMuPDF): verificados `fut_cargo_pendiente_p1.png` y `fut_cargo_pagado_p1.png` sin solapamientos; API en vivo (`127.0.0.1:3001`) y navegador (`http://localhost:5174/mesa-partes`) confirmando `Coordinación de Manejo Forestal` en `p2-fila-09` y `Coordinación de Producción Agropecuaria` en `p2-fila-10` y `p3-fila-01..07`.
- **Simplificación de textos en Paso 1 (`2026-12-07`, [MesaPartesDigitalPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/tramite/MesaPartesDigitalPage.tsx)):**
  - Actualizado el bloque a `Canal de notificación y entrega *` (`Por correo electrónico`, `Recojo presencial en ventanilla` y `Casilla Electrónica SIGD`), retirado el aviso técnico `"Envío SMTP institucional habilitado..."` / `"titularidad"`, y simplificados los botones OTP a `Enviar código` / `Validar`. Verificado con `npm --prefix frontend run build` (`0`), 5 suites `MesaPartes*.test.tsx` (`5/5 archivos, 25/25 PASS`) y captura en vivo (`http://localhost:5174/mesa-partes`).

### 107. Limpieza y Hardening de Producción — Fase 1 (2026-12-07)
- **Hardening HTTP, CORS, CSP y Rutas Demo en Backend:**
  - **[app.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/app.ts):** el router de simulación QR (`crearRouterCheckoutDemo` -> `/demo-pay/:token`) ahora solo se monta cuando `NODE_ENV !== 'production' && DEMO_QR_ENABLED === 'true'`.
  - **[cors.middleware.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/middleware/cors.middleware.ts):** separados `ORIGENES_DEFAULT_PROD` (sin `localhost`/`127.0.0.1`) y `ORIGENES_DEFAULT_DEV`; en `NODE_ENV=production` no se admiten orígenes localhost por defecto.
  - **[security-headers.middleware.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/middleware/security-headers.middleware.ts):** mantiene CSP estricta en endpoints `/api`, `/health`, `/ready` y `/demo-pay`, y habilita `CSP_SPA_INTEGRADA` (con `blob:` para vistas previas PDF, `data:` para QR y `http://127.0.0.1:*` / `http://localhost:*` para el puente USB local DNIe) cuando `SERVE_STATIC_FRONTEND === 'true'`.
  - Agregada suite **[production-hardening.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/middleware/production-hardening.spec.ts)** (`4/4` tests PASS).
- **Separación por Entorno y Limpieza Visual UI en Frontend (manteniendo `.env.lab` intacto):**
  - **[vite-env.d.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/vite-env.d.ts) y [env.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/config/env.ts):** incorporados `VITE_LAB_MODE`, `VITE_DNIE_BRIDGE_URL` y el helper `esModoLaboratorio()`.
  - Limpiadas y condicionadas etiquetas de laboratorio/demo en producción en: [CertificadoEstudiosPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/CertificadoEstudiosPanel.tsx) (oculta checkbox y datos sintéticos DEMO fuera de lab), [PanelConstanciaInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelConstanciaInstitucional.tsx), [PanelInformeTecnico.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelInformeTecnico.tsx), [PanelOficioInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelOficioInstitucional.tsx), [PanelResolucionInstitucional.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/documentos/PanelResolucionInstitucional.tsx), [BandejaMemorandosPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/BandejaMemorandosPage.tsx), [EditarMemorandoPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/EditarMemorandoPage.tsx), [RequerimientosInternosPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/documentos/RequerimientosInternosPage.tsx), [BandejaComercialPage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/comercial/BandejaComercialPage.tsx), [CentroIdiomasFlujoPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/CentroIdiomasFlujoPanel.tsx) y [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx). Se conservó intacta la advertencia criptográfica en el Validador CVD (`CvdIntegrityReport.tsx` / `CvdVerificationResult.tsx`).
- **Reparación de Pruebas Unitarias Rotas e Higiene de Workspace:**
  - **Backend (`3/3` suites reparadas):** [politicasDocumentales.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/politicasDocumentales.service.ts) (`formatearEtiquetaPlantillaUi` null-safe -> corrige `bloque6a4-observaciones-devoluciones.spec.ts`), [lecturas.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/lecturas.spec.ts) (`incluirFeriadosNacionalesPeru: false` en test sintético) y [workflow-derivaciones-5g.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/rutadoc/workflow-derivaciones-5g.spec.ts) (`PM-5G-21` y `PM-5G-22` actualizados con mocks de `resolverSnapshotSeguro` y `resolverDestinatarioArea`).
  - **Frontend (`4/4` suites reparadas):** [CatalogoTupaPage.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/CatalogoTupaPage.test.tsx) (p3-fila-06 homologado M80 como solicitud comercial), [rutadoc-g6-04.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/integration/expedientes/rutadoc-g6-04.test.tsx) (etiquetas actuales de `RutaDocSla.tsx`), [AccionesModales.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/AccionesModales.test.tsx) (`clave_idempotencia` en `DerivacionModal`) y [Bloque6a3IntegridadTrazabilidad.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a3IntegridadTrazabilidad.test.tsx) (etiquetas humanizadas de `etiquetaExpediente`), además de pasar `esEntornoLaboratorio={true}` en [Bloque6a1SustentoAtencionInf.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Bloque6a1SustentoAtencionInf.test.tsx).
  - Eliminados residuales no rastreados `backend/.env.ricardo-a-test` y `.vite/` en raíz; `.env.lab` backend/frontend preservados intactos.
- **Verificación tras la última edición (`2026-12-07`):**
  - Backend: `npm --prefix backend run build` (`tsc`) `0`; suite unitaria completa `npm --prefix backend test -- --run tests/unit`: **138 passed | 1 skipped (139)** (**0 failed**).
  - Frontend: `npm --prefix frontend run build` (`tsc --noEmit && vite build`) `0`; corrida focalizada de 16 archivos reparados y afectados (`CatalogoTupaPage`, `rutadoc-g6-04`, `AccionesModales`, `Bloque6a3IntegridadTrazabilidad`, `Bloque5a*`, `Bloque5b*`, `Bloque6a*`, `Bloque4a*`, `validadorCvd`, `MesaPartes*`): **16/16 archivos PASS**.
- **Pendiente Fase 2:** Portar migraciones `62..83` fuera del candado `sigd_lab` hacia producción y ajustar manifiestos de despliegue (`Dockerfile` / `docker-compose.prod.yml` / `render.yaml`) según la opción de hosting elegida por el usuario.

### 108. Fase 2 Producción — Migraciones Portables M01..M84, Bootstrap Admin y Compatibilidad Web Gratuita (2026-12-07)
- **Migración limpia M84 (con rollback obligatorio):**
  - **[84_sigd_produccion_catalogo_limpio.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/84_sigd_produccion_catalogo_limpio.sql)** (y rollback **[84_sigd_produccion_catalogo_limpio.rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollback/84_sigd_produccion_catalogo_limpio.rollback.sql)**): retira `[Provisional Lab]` / `[PROVISIONAL LAB]` en `sigd_doc.tipo_documento`, `sigd_doc.configuracion_tipo_documento` y `sigd_doc.plantilla_documental` para `REQ_INT` y `CERT_ESTUDIOS`.
- **Perfil de Migraciones Productivo `PRODUCTION_2026_V1` (M01..M84 sin alterar checksums de `sigd_lab`):**
  - **[production-bootstrap.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/db/production-bootstrap.ts)** y **[migrate.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/db/migrate.ts):** cuando `SIGD_MIGRATION_PROFILE=PRODUCTION_2026_V1`, ejecuta el baseline completo M01..M61 (cargando `tupa-suiza-2026.staging.json` entre M28 y M29 y áreas raíz `DIR`/`SDA` antes de M46) y aplica en modo portable los 23 scripts aditivos `62..84` (`normalizarSqlPortableProduccion` remueve únicamente la guarda `current_database() <> 'sigd_lab'` y `BEGIN/COMMIT` externos sin modificar los archivos en disco ni los SHA-256 registrados en `sigd_lab`).
  - **[migrate-cli.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/db/migrate-cli.ts)** y **[backend/package.json](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/package.json):** soporta `--profile=PRODUCTION_2026_V1` y agrega los scripts `migrate:prod` y `bootstrap:admin`.
  - **[bootstrap-superadmin.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/bootstrap-superadmin.ts):** alta idempotente y fail-closed del superadministrador inicial de producción en `DIR` vía variables `BOOTSTRAP_ADMIN_*` (sin credenciales hardcodeadas).
- **Compatibilidad Cloud Web Gratuita (Neon + Upstash + Supabase S3 + Render):**
  - **[database.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/database.ts) y [bridge-notificacion.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/realtime/bridge-notificacion.ts):** `requiereSslPostgres()` unificado para Neon/Supabase/Render/`sslmode=require`/`DB_SSL=true`.
  - **[redis.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/cache/redis.service.ts), [firmaSession.store.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/firmaSession.store.ts) y [dniePreparation.store.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dniePreparation.store.ts):** soporte TLS automático para URLs `rediss://` (Upstash) y `connectTimeout: 5000`.
  - **[s3.config.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/config/s3.config.ts):** validación fail-closed `S3_CREDENTIALS_REQUIRED_IN_PRODUCTION` en `NODE_ENV=production` si S3 está activo con credenciales por defecto de MinIO local.
  - **[Dockerfile](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/Dockerfile), [render.yaml](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/render.yaml), [backend/.env.example](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/.env.example) y [DESPLIEGUE_WEB_GRATUITO_SIGD.md](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/docs/DESPLIEGUE_WEB_GRATUITO_SIGD.md):** configurados con `SIGD_MIGRATION_PROFILE=PRODUCTION_2026_V1`, `STORAGE_DRIVER=s3`, `DISABLE_S3=false` y guía paso a paso 100% sin costo ni tarjeta.
  - **Paquete Oracle Cloud Always Free (ARM + Docker + Caddy HTTPS automático):** agregados **[docker-compose.oracle.yml](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/docker-compose.oracle.yml)** (PostgreSQL 18 + Redis 7 autenticado + MinIO S3 + `minio-init` con creación automática del bucket `sigd-expedientes` + `sigd` + Caddy 2 HTTPS con soporte SSE `flush_interval -1`), **[Caddyfile](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/deploy/oracle/Caddyfile)**, **[.env.oracle.example](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/.env.oracle.example)** (con `.env.oracle` protegido en [.gitignore](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/.gitignore)) y guía completa **[DESPLIEGUE_ORACLE_CLOUD_FREE.md](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/docs/DESPLIEGUE_ORACLE_CLOUD_FREE.md)**. Validado con `docker compose --env-file .env.oracle.example -f docker-compose.oracle.yml config` (`exit 0`) y `backend/dist/src/tools/bootstrap-superadmin.js` compilado.
- **Verificación tras la última edición (`2026-12-07`):**
  - Prueba empírica en BD PostgreSQL temporal vacía (`sigd_prod_verify_tmp`): `npm --prefix backend run migrate:prod` aplicó **83 scripts** en orden (`M01..M84`), segunda corrida reportó `0` nuevas (idempotente), contrato verificado **`72` TUPA | `17` áreas vigentes | `11` programas | `0` `[Provisional Lab]`**; `npm --prefix backend run bootstrap:admin` creó y actualizó idempotente `admin.prod.test | SUPERADMINISTRADOR | DIR`; BD temporal eliminada e intacta `sigd_lab` (`127.0.0.1:3001/health -> ok`, `/ready -> ok`).
  - Tests nuevos: **[production-bootstrap.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/db/production-bootstrap.spec.ts)** (`4/4` PASS) y **[production-hardening.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/middleware/production-hardening.spec.ts)** (`4/4` PASS).
  - Builds y suite completa: `npm --prefix backend run build` (`tsc`) `0`, `npm --prefix backend test -- --run tests/unit` (**139 passed | 1 skipped (140)**, **0 failed**) y `npm --prefix frontend run build` (`tsc --noEmit && vite build`) `0`.

### 109. Despliegue Productivo en Vivo — Oracle Cloud Always Free (`E2.1.Micro`) + Cloud Services (2026-12-08)
- **Infraestructura Activa (`\$0/mes`, 24/7 sin cold-start):**
  - **Servidor Web / Reverse Proxy:** VM Oracle Cloud Always Free **`sigd-suiza-prod`** (`VM.Standard.E2.1.Micro`, `1` OCPU, `1` GB RAM + `/swapfile` `4` GB, `100` GB disco, Ubuntu 24.04 x86_64) en `us-ashburn-1` (`AD-2`), IP pública `143.47.126.129`, puertos `22`/`80`/`443` habilitados en `Default Security List for vcn-sigd-prod` y `iptables` (`netfilter-persistent`), Docker `29.10.1` + Docker Compose `v5.8.1`.
  - **Dominio y TLS:** **`https://sigd-suiza.duckdns.org`** (DuckDNS -> `143.47.126.129`) con certificado automático **Let's Encrypt** emitido por `sigd_prod_caddy` (`caddy:2-alpine`).
  - **Stack Ligero en Repo:** **[docker-compose.oracle-micro.yml](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/docker-compose.oracle-micro.yml)** y **[.env.oracle-micro.example](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/.env.oracle-micro.example)** (`.env.oracle-micro` protegido en **[.gitignore](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/.gitignore)**). El contenedor `sigd_prod_app` (`NODE_OPTIONS=--max-old-space-size=512`, `DB_POOL_MAX=6`, `DB_SSL=true`) se compiló en `linux/amd64` y se cargó en la VM (`94f4f2ce4b55`).
  - **Servicios Gestionados Externos (Capa Gratuita):**
    - **PostgreSQL:** Neon Serverless (`us-east-1`, conexión directa sin pooler, `?sslmode=require`) con migraciones `PRODUCTION_2026_V1` (`M01..M84`) aplicadas y verificadas.
    - **Redis TLS:** Upstash (`sigd-redis`, `us-east-1`, `rediss://`) verificado en arranque (`DOC-01`).
    - **Object Storage S3:** Supabase Storage (`sigd-bartra-demo`, `us-west-2`, bucket privado `sigd-expedientes`).
    - **Correo SMTP:** Gmail institucional configurado vía variables en `/home/ubuntu/sigd/.env.oracle-micro` (`chmod 600` en la VM; sin secretos en el repo).
- **Bootstrap Inicial de Acceso (`SUPERADMINISTRADOR`):**
  - Cuenta creada vía `bootstrap-superadmin.js` dentro de `sigd_prod_app`: usuario `admin.suiza` (`Carlos Alberto Mendoza Saldaña`, correo `direccion@iestpsuiza.edu.pe`, área `DIR`, sin etiquetas `lab`/`demo`).
- **Verificación HTTPS en Vivo (`2026-12-08`):**
  - `GET https://sigd-suiza.duckdns.org/health` -> `200 OK` (`status=ok`, `estado=UP`).
  - `GET https://sigd-suiza.duckdns.org/ready` -> `200 OK` (`status=ok`, `estado=READY`).
  - `GET https://sigd-suiza.duckdns.org/` -> `200 OK` (SPA React servida por `sigd_prod_caddy` con HTTPS válido).
  - `POST https://sigd-suiza.duckdns.org/api/v1/auth/login` (`identificador: admin.suiza`) -> `200 OK` (`accessToken`, `refreshToken`, `rol: SUPERADMINISTRADOR`).
  - `GET https://sigd-suiza.duckdns.org/demo-pay/probe` -> no expone checkout demo (`HAS_CHECKOUT_HTML=False`).

### 110. Puente Windows DNIe, Migración M85 y 6 Casos Listos Antes de Firma en Producción (`2026-12-08`)
- **Trust Store Oficial RENIEC + Puente Local USB Windows (`http://127.0.0.1:4789`):**
  - **[reniec-iofe-ca.pem](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/assets/certs/reniec-iofe-ca.pem):** certificados públicos CA raíz/intermedios RENIEC/ECERNEP (`4` bloques PEM: `ECERNEP PERU CA ROOT 3`, `ECEP-RENIEC CA Class 2 II`, `ECEP-RENIEC` y `ECEP-RENIEC CA Class 2`) cargados vía `DNIE_ROOT_CA_FILE` en producción (`sigd_prod_app:/app/backend/src/assets/certs/reniec-iofe-ca.pem`) desde **[dnieFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.service.ts)**, **[memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts)** y **[padesVerifier.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesVerifier.service.ts)**, con suite **[dnie-reniec-prod.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/dnie-reniec-prod.spec.ts)** (`dnie-reniec-prod.spec.ts` + `dnie-firma-5i.spec.ts`: `31 passed`). Incluye `DNIE_ALLOW_ANY_VALID_RENIEC=true` en `sigd_prod_app` para permitir firmar en demo con cualquier DNIe físico RENIEC válido (sin omitir validación de cadena ni firma RSA-SHA256).
  - **[dnie-local-bridge.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/dnie-local-bridge.ts), [Iniciar-Puente-DNIe-SIGD.bat](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/Iniciar-Puente-DNIe-SIGD.bat), [LocalBridgeDniProvider.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/services/dnie/LocalBridgeDniProvider.ts) y [ResolverModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ResolverModal.tsx):** puente USB local Windows (`127.0.0.1:4789`, `npm --prefix backend run dnie:bridge`, caché `4000 ms` + deduplicación), CORS para `https://sigd-suiza.duckdns.org`, timeout cliente de `15000 ms`, lanzador visible [Iniciar-Puente-DNIe-SIGD.bat](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/Iniciar-Puente-DNIe-SIGD.bat) (`WinSta0\\Default`) y botón **"Reintentar detección"** manteniendo la UI limpia solo para firma USB DNIe directa (sin apps externas). Verificado con `dnie-reniec-prod.spec.ts` + `dnie-firma-5i.spec.ts` (`32 passed`) y `ResolverModalDnie.test.tsx` + `Fase5HPortalesContextos.test.tsx` (`34 passed`).
  - **Logo Oficial y PDFs Limpios en Producción (`2026-12-08`):** actualizadas rutas reales del escudo en [institucionalPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/institucionalPdf.helper.ts) y [logoInstitucional.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/shared/logoInstitucional.ts) (`src/assets/logo-suiza.png` + rutas Docker `/app/backend/src/assets/logo-suiza.png`), y condicionadas las marcas/textos `SIGD_LAB` / `LABORATORIO` / `BLOQUE 5A` / `SIN VALIDEZ OFICIAL` fuera de producción (`NODE_ENV === 'production' || APP_ENV === 'production'`) en [certificadoEstudios.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudios.service.ts), [certificadoEstudiosPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudiosPdf.service.ts), [constanciaPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/constanciaPdf.helper.ts), [oficioPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/oficioPdf.helper.ts), [resolucionPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionPdf.helper.ts) y [requerimientoInternoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientoInternoPdf.service.ts). Verificado con `bloque5a-certificado.spec.ts`, `bloque5b1-oficios.spec.ts`, `bloque5b2-constancias.spec.ts`, `bloque5b3-resoluciones-fase2a.spec.ts` y `dnie-reniec-prod.spec.ts` (`19 passed`).
  - **URLs Prefirmadas Supabase S3 y CSP (`2026-12-08`):** corregido `CanonicalURI` SigV4 en [s3-storage.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/storage/s3-storage.service.ts) (`basePath + uriRelativa` para preservar `/storage/v1/s3` de `S3_ENDPOINT` en `HEAD`/`GET`/`PUT`) y autorizado el origen HTTPS externo de `S3_ENDPOINT` en `connect-src`/`frame-src`/`object-src` de [security-headers.middleware.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/middleware/security-headers.middleware.ts). Verificado con `storage-presign-headers.spec.ts` + `production-hardening.spec.ts` (`9 passed`) y descarga real `HEAD`+`GET` (`%PDF-`) en Supabase S3.
  - **URLs Dinámicas en Códigos QR y Seguimiento Ciudadano (`2026-12-08`):** creado helper centralizado [urlPublica.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/shared/urlPublica.ts) (`obtenerUrlBasePublica`, `construirUrlConsultaPublica`, `construirUrlValidadorCvd` con precedencia `PUBLIC_APP_URL > RENDER_EXTERNAL_URL > FRONTEND_URL > HOST_PUBLICO > APP_URL > PUBLIC_DOMAIN`) y eliminados los enlaces codificados en duro `https://sigd.iestp-suiza.edu.pe` en [mesaPartesDigital.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/mesaPartesDigital.service.ts), [ventanillaPresencial.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/ventanillaPresencial.service.ts), [tramites.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tramites.controller.ts), [documento-storage.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/storage/documento-storage.service.ts), [consultaPublica.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/consultaPublica.service.ts), [memorandosFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/memorandosFirma.service.ts), [resoluciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resoluciones.service.ts) (`/validador-cvd?cvd=`), [cvdStamp.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/cvdStamp.service.ts), [cedulaAcuse.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/identicore/cedulaAcuse.service.ts), [notificador-institucional.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/email/notificador-institucional.service.ts), [despachador-notificaciones.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts), [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts), [flujoCertificado.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/flujoCertificado.service.ts) y [entregaExterna.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts). Validado con [urlPublica.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/shared/urlPublica.spec.ts) (`5` suites / `29 passed`, `tsc` `0`).
  - **Rediseño Minimalista del FUT, Sello Digital y Solicitudes Formales (`2026-12-08`):** modernizados [futPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/futPdf.helper.ts) y [generarFutDigital.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/generarFutDigital.ts) eliminando recortes de texto (`.slice` ciegos reemplazados por `ajustarTextoAlAncho`, formato 24h `hour12: false`, separación clara en Sección II y ajuste dinámico con `envolverLineasPdf` en `CONSTANCIA DE RECEPCIÓN SIGD`), mejorando márgenes de secciones (`I.`–`VII.`) y sustituyendo el recuadro doble por tarjeta minimalista (`#F8FAFC`, barra lateral de acento, QR enmarcado y franja inferior limpia para Tesorería `PENDIENTE`/`PAGADO`). Validado con `tsc` + `fut-cargo-email-adjuntos.spec.ts` + `institucionalPdf.spec.ts` (`13 passed`), `generarFutDigital.test.ts` (`3 passed`), build frontend producción (`LOCALHOST_3000_MATCHES=0`), inspección visual de los PDFs en `1` sola página A4, despliegue completo en `sigd_prod_app` (`225056304c87`) y regeneración verificada en S3 (`shaOk=true`, `lenOk=true`, `pages=1`, `qrOk=true`) de las 3 Solicitudes Administrativas formales y los 6 FUT/Cargos de `EXP-2026-000002`..`EXP-2026-000004`.
  - **Acceso Directo al PDF Firmado y Limpieza de Jerga Técnica en UI (`2026-12-08`):** agregado botón **"Ver documento firmado (PDF)"** inmediatamente tras completar la firma DNIe en [ResolverModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ResolverModal.tsx) (`rutaDoc.obtenerUrlArchivo` con enlace de respaldo si el navegador bloquea popups) y en el banner verde `RESUELTO` de [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx), además de limpiar texto técnico (`SHA-256`, `WORM`, `MinIO/S3`, `Bloque 5B-2`, `CN=...`, `"Sujetando firma en dispositivo..."`, `"Certificado Demostrativo"`, `"BOLA titular"`, etc.) en `ResolverModal`, `ExpedienteDetallePage`, `CertificadoEstudiosPanel`, `CentroIdiomasFlujoPanel`, `NotificacionDetailModal`, `AcuseNotificacionModal`, `CasillaElectronicaPage`, `ModalVistaPreviaPdf`, `FileUploadDropzone`, `StepConfirmacion`, `StepDocumentos`, `PanelConstanciaInstitucional`, `PanelResolucionInstitucional`, `PanelInformeTecnico`, `TupaAdminPage`, `RolesPermisosPage`, `RolePermissionMatrix`, `EncargaturasYAutorizacionPanel` y `UsuarioPrivilegiosModal` (moviendo hashes técnicos a bloques `<details>` colapsables). Validado con 9 suites Vitest (`74 passed`), build producción (`tsc --noEmit && vite build`, `LOCALHOST_3000_MATCHES=0`) y desplegado en `sigd_prod_app` (`f5403de29b1d`, `/health`=`ok`, `/ready`=`READY`, `assets/index-Ace9OXPW.js`).
  - **[Dockerfile](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/Dockerfile)** y **[docker-compose.oracle-micro.yml](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/docker-compose.oracle-micro.yml):** actualizados con `VITE_DNIE_BRIDGE_URL=http://127.0.0.1:4789` y `DNIE_ROOT_CA_FILE`, compilados y desplegados en `sigd_prod_app` (`143.47.126.129`).
- **Migración Incremental M85 (+ Rollback):**
  - **[85_sigd_workflows_5_procedimientos_m82.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/85_sigd_workflows_5_procedimientos_m82.sql)** (y rollback **[85_sigd_workflows_5_procedimientos_m82_rollback.sql](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/migraciones/rollbacks/85_sigd_workflows_5_procedimientos_m82_rollback.sql)**): asigna en `sigd_rut.workflow_procedimiento_config` las versiones `V2.0` (`WF_TUPA_DOC_SDA_DIR:V2.0`, `WF_TUPA_DOC_SDA_SDA:V2.0`, `WF_TUPA_DOC_DIR_DIR:V2.0`) a los 5 procedimientos habilitados en M82 (`p4-fila-16`, `p5-fila-05`, `p5-fila-08`, `p6-fila-02`, `p6-fila-03`). Aplicada y verificada en Neon (`wf_cnt = 1` en los 5).
- **6 Casos Reales Listos en Vivo Antes de Firma (`https://sigd-suiza.duckdns.org/`, `0` firmas aún; 4 expedientes recreados limpios el `2026-12-08` con logo oficial y QR hacia `sigd-suiza.duckdns.org`):**
  1. `SOL-2026-000001` (`2b6f07d7-dfff-42c0-aa0a-256c3b1a8be4`): Venta de Patos BB (`p2-fila-10`, S/ 45.00), estado `PENDIENTE_AUTORIZACION_SALIDA` en `COORD_PAGR` (`coord.pagr`).
  2. `SOL-2026-000002` (`c15d8dfe-e400-4e81-a62b-e48d6333377b`): Venta de Mangos (`p2-fila-09`, S/ 30.00), estado `PENDIENTE_AUTORIZACION_SALIDA` en `COORD_MFOR` (`coord.mfor`).
  3. `EXP-2026-000001` (`a43bcdea-eed6-40aa-b3a3-a6ade9b6b07e`): Alquiler del Auditorio (`p2-fila-06`), estado `EN_FIRMA` en `DIR` (`director.suiza`).
  4. `EXP-2026-000002` (`2f1955a7-d1bf-4be3-8032-8eb4548ec6fe`): Certificado de Inglés (`p1-fila-06`), estado `EN_FIRMA` / Paso 6 en `DIR` (`director.suiza`).
  5. `EXP-2026-000003` (`56362209-1c46-44b7-99a2-deb3bf0b77ca`): Certificado de Estudios Superiores (`p4-fila-06`, borrador `CERT-EXP-2026-000003-8BD15E` sin marcas de laboratorio y con escudo Suiza), estado `EN_FIRMA` en `DIR` (`director.suiza`).
  6. `EXP-2026-000004` (`5a796bc2-6b18-4de6-bfab-865ec3bc3fa1`): Constancias (`p5-fila-08`), estado `EN_FIRMA` en `SDA` (`subdirector.suiza`, paso `6/6`).

### 111. Firma Híbrida 24/7 en Nube, Limpieza PDF/Roles/Etapas y Lanzador Silencioso (`2026-12-09`)
- **Firma Digital Híbrida (Certificado Institucional en Servidor + DNIe USB Automático):**
  - **[dnieFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.service.ts) y [dnieFirma.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.router.ts):** agregado `POST /api/v1/firma/dnie/firmar-institucional` (`cargarCertificadoInstitucionalServidor`, `firmarDocumentoInstitucionalServidor`) con verificación estricta de facultad de firma en contexto `INSTITUCIONAL` (sin bypass `ADMINISTRADOR`), validación de contraseña vía `Argon2Service.verify` (`401 CREDENCIALES_FIRMA_INVALIDAS`), firma `RSA-SHA256` + autoverificación en servidor, registro WORM `SELLO_INSTITUCIONAL_SERVIDOR` en `sigd_doc.firma_digital_documento` y transición de `sigd_doc.resolucion` a `FIRMADA`. Configurado en [docker-compose.oracle-micro.yml](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/docker-compose.oracle-micro.yml) mediante `./certs:/app/certs:ro` (`INSTITUTIONAL_SIGN_CERT_FILE`, `INSTITUTIONAL_SIGN_KEY_FILE`) y llave/certificado X.509 RSA-2048 generado en la VM (`/home/ubuntu/sigd/certs/institucional-suiza.{crt,key}`).
  - **[ResolverModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ResolverModal.tsx) y [Iniciar-Puente-DNIe-Silencioso.vbs](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/Iniciar-Puente-DNIe-Silencioso.vbs):** selector híbrido entre `Certificado Institucional` (disponible 24/7 desde cualquier PC/celular sin depender de laptop encendida) y `DNIe Físico (USB)` (autodetección automática solo cuando hay lector/certificado `CERTIFICADO_VALIDO` en `127.0.0.1:4789`), contraseña institucional sin mensajes técnicos (`Failed to fetch` reemplazado) y lanzador silencioso en segundo plano para Windows.
  - **[CentroIdiomasFlujoPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/CentroIdiomasFlujoPanel.tsx):** eliminados textos `"demostrativo"`, `"LAB"` y modo manual de contingencia escaneada; conectado el Paso 6 (`puedeVisarDireccion`) a firma real (`/api/v1/firma/dnie/firmar-institucional` + `visar-y-firmar`).
- **Requisitos Automáticos, Acuses y Rediseño Sobrio de PDFs:**
  - **[tupaRequisitos.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/tupaRequisitos.service.ts):** auto-validación de requisitos internos equivalentes a `Emisión de la B/V` / `Boleta de Venta` como `VALIDADO` cuando el expediente cuenta con orden de pago confirmada/pagada (`EXP-2026-000002` verificado con `Emisión de la B/V: VALIDADO`).
  - **[derivacionInteligente.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivacionInteligente.service.ts) y [acuseRecepcionPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/acuseRecepcionPdf.helper.ts):** acuses internos `ACUSE-INT-...` con nombres reales del remitente y receptor desde `sigd_auth.cuenta_usuario`/`persona_natural` y sin filas técnicas ni UUIDs (`Transición de Estado RutaDoc`, `ID Movimiento Recepción`, `SHA-256`, notas WORM).
  - **[institucionalPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/institucionalPdf.helper.ts), [suizaPdfLayout.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/suizaPdfLayout.helper.ts), [futPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/futPdf.helper.ts) y [generarFutDigital.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/generarFutDigital.ts):** cabecera unificada a `1` sola línea sobria y tarjeta `Cargo Digital` minimalista blanca con borde fino (`0.6pt`) y pie limpio de Tesorería.
- **Limpieza de Permisos y Etapas en UI ([ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx)):**
  - Acciones financieras (`+ Registrar Pago Adicional`, `Devolución`, `Solicitar Devolución`, `Generar orden de pago`) restringidas exclusivamente a `TESORERIA` / `MESA_PARTES` (`DIRECTOR`/`SECRETARIO`/`ESPECIALISTA` visualizan solo lectura y `Ver Recibo`); títulos de modales limpios sin etiquetas internas; redacción/asociación de documentos bloqueada en `EN_FIRMA`/`RESUELTO`/`ARCHIVADO` y filtrada por tipos pertinentes, eliminando bloques diagnósticos técnicos y alertas contradictorias.
- **Pruebas y Despliegue (`2026-12-09`):** `5` suites backend (`47 passed`, incluyendo [firma-institucional-servidor.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/firma-institucional-servidor.spec.ts)), `6` suites frontend (`50 passed` incluyendo [Fase3DevolucionesSobrepagos.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/pages/Fase3DevolucionesSobrepagos.test.tsx) y `ResolverModalDnie.test.tsx`), build producción (`tsc --noEmit && vite build`, `LOCALHOST_3000_MATCHES=0`) desplegado en Oracle Cloud (`sigd_prod_app` imagen `bc316d85a3df`, bundle `assets/index-BbN1aKZ-.js`).
- **Conector Nativo Portable de Windows compatible con Smart App Control (`Conector-DNIe-Suiza.cmd`):**
  - **[ConectorDnieSuiza.cs](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/tools/conector-dnie-windows/ConectorDnieSuiza.cs) y [build.ps1](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/tools/conector-dnie-windows/build.ps1):** lanzador autocontenido UTF-8 sin BOM ([Conector-DNIe-Suiza.cmd](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/assets/downloads/Conector-DNIe-Suiza.cmd), `136676` bytes en disco / `136624` chars) que ejecuta el código C# en memoria con `powershell.exe` + `Add-Type` (binario firmado por Microsoft, evitando bloqueos de Smart App Control `VerifiedAndReputablePolicyState=1` en Windows 11 sobre `.exe` sin firma) sin `/min`. Blindado contra `IOException`/`SocketException`/`ObjectDisposedException` en desconexiones abruptas TCP/RST, instancia única `Mutex`, ícono de bandeja (`NotifyIcon`), `TcpListener(IPAddress.Loopback, 4789)` con CORS + `Access-Control-Allow-Private-Network: true`, inicio automático vía `%LOCALAPPDATA%\SIGD\iniciar-conector.ps1` en `HKCU\...\Run`, pre-calentamiento automático en segundo plano al iniciar (`53 ms` en la primera consulta `/estado`), caché por `(lectorNombre, atrHex)`, memorización `WinningComboByAtr`, bitácora de tiempos sin PIN en `%LOCALAPPDATA%\SIGD\conector.log`, descubrimiento PC/SC multi-perfil (`winscard.dll`) y diálogo modal `PinFirmaDialog` invocado en el hilo UI principal (`TrayBridgeContext.InvokeOnUiThread`) con `AttachThreadInput` + `ShowWindow(SW_SHOW)` + `ShowWindow(SW_RESTORE)` + `SetWindowPos(HWND_TOPMOST)` + `SetForegroundWindow` para aparecer visible y enfocado sobre Brave/Chrome.
  - **[dniePreparation.store.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dniePreparation.store.ts), [dnieFirma.router.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.router.ts) y [ResolverModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ResolverModal.tsx):** TTL de preparación ampliado a `1800` segundos (`30` min) con auto-renovación transparente en `ejecutarFirmaDnie` si han pasado `> 15` min, endpoint público `GET /api/v1/firma/dnie/conector-windows` (`Content-Disposition: attachment; filename="Conector-DNIe-Suiza.cmd"`), botón **`Descargar Conector DNIe (Windows)`** en `DNIe Físico (USB)` y mensaje claro ante timeout. Validado con [firma-institucional-servidor.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/firma-institucional-servidor.spec.ts) (`3/3`), `dnie-reniec-prod.spec.ts` (`4/4`), `dnie-firma-5i.spec.ts` (`28/28`) y [ResolverModalDnie.test.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/tests/unit/components/ResolverModalDnie.test.tsx) (`6/6`).
  - **Diagnóstico Crítico de Escritorio Aislado (`WinSta0\exebox-*`) y Endurecimiento del Conector (`2026-12-09`):**
    - *Trampa operativa detectada:* los comandos lanzados desde shells automatizados del agente corren en un escritorio efímero aislado (`WinSta0\exebox-*`), pero `127.0.0.1:4789` es global al host. Cuando una instancia del conector (ej. `PID 9604`) queda escuchando desde ese shell, Brave en `WinSta0\Default` conecta sin error, pero `PinFirmaDialog` se abre invisible en `WinSta0\exebox-*` y mantiene el `Mutex` bloqueado. **Regla estricta:** NUNCA dejar procesos GUI del conector iniciados desde `run_command` escuchando en `127.0.0.1:4789`; el usuario debe hacer doble clic en `Conector-DNIe-Suiza.cmd` directamente desde su propio Explorador/Descargas (`WinSta0\Default`).
    - *Endurecimiento en [ConectorDnieSuiza.cs](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/tools/conector-dnie-windows/ConectorDnieSuiza.cs):* registro de `Application.ThreadException`, errores HTTP `AppBridgeException`/`Exception` y contexto (`pid`, `desktop` vía `GetThreadDesktop` + `GetUserObjectInformationW`, `pin_dialog_shown vis/fg`) en `conector.log` (sin PIN ni cuerpos HTTP); bloqueo de concurrencia `Interlocked` `_signingInProgress` en `POST /firmar` (HTTP `409 FIRMA_EN_PROGRESO`); temporizador de autocancelación `_timeoutTimer` a `115000 ms` en `PinFirmaDialog`; y `ShowWindow(Handle, 5)` previo a `ShowWindow(Handle, 9)`. Verificado con `Add-Type` (`SigdConectorDnie.Program`), `35/35` pruebas backend, puerto `4789` libre (`0` listeners), y desplegado en Oracle Cloud vía capa overlay sobre `sigd-sigd:latest` (`0140dd423534`, `/health`=`ok`, `/ready`=`READY`, descarga en vivo HTTP `200`, `136624` caracteres, `pin_dialog_shown=True`).
- **Rediseño Ejecutivo A4, Orden Multipágina y Tarjeta Moderna de Firma Digital (`2026-12-09`):**
  - **[types.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/types.ts) y [a4Generator.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/a4Generator.service.ts):** cabecera de 1ª hoja con línea horizontal única (`0.85pt`), eliminación de espacios muertos en `altoMembrete`, encabezado de continuación bilateral en páginas 2+ (`sigla` a la izquierda + `numeroDocumento` a la derecha sobre línea fina), artículos cortos (`<= 5` líneas) y cierres (`mantenerConSiguiente: true`) atómicos sin cortes feos, zona atómica reservada para firma (`reservarSelloDigital: true`, `78pt`) y metadato `SIGD_SIGN_Y:<cursor>` en `keywords` para anclar el sello exactamente en la última página.
  - **[cvdStamp.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/cvdStamp.service.ts):** retirados el QR flotante superior en cada página y el texto vertical rotado 90° en el margen derecho; reemplazados por una línea sobria de verificación al pie y un marcador limpio de 2 columnas pre-firma en la zona reservada.
  - **[resoluciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resoluciones.service.ts), [dnieFirma.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/dnieFirma.service.ts) y [rutadoc.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.controller.ts):** helper `normalizarEtiquetaTipoDoc` (`NATURAL` -> `DNI`, `JURIDICA` -> `RUC`), eliminación de título duplicado y fórmula `"Regístrese, comuníquese y archívese."` ligada al sello, nuevo estampador `estamparSelloFirmaDigitalModernoPdf` (diseño limpio integrado sobre fondo blanco puro **sin recuadro, sin tinte y sin barra lateral** — solo el **escudo oficial del IESTP "Suiza"** alineado al margen izquierdo, datos reales + badge `DNIe · RENIEC` / `CERTIFICADO INSTITUCIONAL`, línea divisoria vertical sutil `0.5pt`, y QR + `VALIDACIÓN CVD` envuelto sin desborde al margen derecho; compartido en pre-firma por `cvdStamp.service.ts` y limpieza de tokens `FIR`/`hard`/DNI en `limpiarNombreFirmanteDisplay`), invocación automática post-commit en `verificarYRegistrarFirmaDnie` y `firmarDocumentoInstitucionalServidor` hacia `firmados/<docId>.pdf`, y entrega prioritaria de `firmados/` desde `obtenerUrlArchivo` / `descargarArchivo` sin alterar `resoluciones/` ni `sha256_firmado`. Validado con [resolucion-layout-firma.spec.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/tests/unit/domains/docucore/resolucion-layout-firma.spec.ts) (`6` suites / `74 passed`), inspección visual sin recuadros, despliegue overlay en `sigd_prod_app` (`bd8a12d18d1a`, `/health`=`ok`, `/ready`=`READY`) y regeneración visual de `firmados/f0c1872f-d334-416c-93df-97912093ec5b.pdf` (`RD-2026-000007` / `CVD-2026-5BED891953C83C89`, `1` página, `379801` bytes, `shaPreserved=ba9794cdef4e`).
- **Tipografía Monocromática Estricta, Entregables Oficiales Escaneados y Documentos de Muestra (`2026-12-09`):**
  - **[a4Generator.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/a4Generator.service.ts), [resoluciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resoluciones.service.ts) y [cvdStamp.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/cvdStamp.service.ts):** eliminados todos los textos e hilos azulados/verdosos en resoluciones oficiales (`numeroDocumento`, línea de membrete, títulos/insignias del bloque de firma y franja de validación CVD), dejando estrictamente negro/carbón y grises neutros en toda la tipografía y conservando a color únicamente el escudo oficial del IESTP "Suiza".
  - **[documento-storage.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/storage/documento-storage.service.ts), [derivaciones.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/derivaciones.controller.ts) y [rutadoc.controller.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/rutadoc/rutadoc.controller.ts):** habilitado prefijo S3 `entregables/`, nuevo endpoint `POST /api/v1/expedientes/:id/entregable-escaneado` (roles institucionales con validación real `%PDF-` y carga en `entregables/<expId>/<docId>.pdf`), priorización de entregables escaneados en `handlerNotificarEntrega` conservando el `cvd` de la resolución, y exposición de `s3Key` en el resumen documental.
  - **[rutadoc.dto.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/rutadoc/rutadoc.dto.ts), [ResolverModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/ResolverModal.tsx), [CentroIdiomasFlujoPanel.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/expedientes/CentroIdiomasFlujoPanel.tsx) y [ExpedienteDetallePage.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/pages/expedientes/ExpedienteDetallePage.tsx):** adjunto opcional de PDF oficial escaneado al resolver trámites o visar certificados de inglés (`Paso 6`), además de botones `"Ver documento entregado (PDF)"` y `"Adjuntar documento escaneado (PDF)"` en expedientes `RESUELTO`.
  - **[generar-documentos-oficiales-muestra.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/generar-documentos-oficiales-muestra.ts):** generador en `documentos-oficiales-muestra/` con `4` documentos escaneados serios (membrete oficial IESTP "Suiza", sello redondo institucional, rúbrica manuscrita y datos ficticios sin palabras `demo`/`lab`/`prueba`): [Certificado_Estudios_Superiores_Andrea_Torres.pdf](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/documentos-oficiales-muestra/Certificado_Estudios_Superiores_Andrea_Torres.pdf), [Certificado_Ingles_Andrea_Torres.pdf](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/documentos-oficiales-muestra/Certificado_Ingles_Andrea_Torres.pdf), [Certificado_Ingles_Geric_Salas.pdf](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/documentos-oficiales-muestra/Certificado_Ingles_Geric_Salas.pdf) y [Constancia_Estudios_Andrea_Torres.pdf](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/documentos-oficiales-muestra/Constancia_Estudios_Andrea_Torres.pdf).
  - **Validación y Producción (`2026-12-09`):** `6` suites backend (`74 passed`), `ResolverModalDnie.test.tsx` (`6 passed`), build frontend limpio (`LOCALHOST_3000/api=0`, `BRIDGE_4789=1`), desplegado en `sigd_prod_app` (`829215dd81bb`, `/health`=`ok`, `/ready`=`READY`), refrescado `RD-2026-000007` (`f0c1872f-d334-416c-93df-97912093ec5b`) en negro monocromático preservando `sha256_firmado`, y adjuntos vivos cargados en `EXP-2026-000002` (`docId=3aac1f12-5ca6-4760-a29b-daa5482953dc`) y `EXP-2026-000003` (`docId=3bcac2ee-ecf9-4cc2-8d7a-1fe84dc04a3b`).
- **Eliminación Total de Textos/Acentos Azules en Correos, PDFs, Excel y Comprobantes (`2026-12-09`):**
  - **Correos HTML:** neutralizados a negro/carbón (`#111111` / `#18181b`) y grises neutros en [despachador-notificaciones.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/audit/despachador-notificaciones.ts) (incluyendo `"FUT con Sello Digital de Cargo"` y `"Seguimiento del Expediente"`), [notificador-institucional.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/core/email/notificador-institucional.service.ts) y [entregaExterna.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/entregaExterna.service.ts).
  - **PDFs y Excel Backend:** neutralizados todos los tonos `COLOR_NAVY`, `COLOR_ACENTO_AZUL`, `azulSuiza`, `azul` y tintes azulados en [institucionalPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/institucionalPdf.helper.ts), [futPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/futPdf.helper.ts), [padesEstampaVisual.util.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/padesEstampaVisual.util.ts), [resoluciones.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resoluciones.service.ts), [certificadoEstudiosPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/certificadoEstudiosPdf.service.ts), [requerimientoInternoPdf.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/requerimientoInternoPdf.service.ts), [resolucionPdf.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/docucore/resolucionPdf.helper.ts), [flujosOperativosSuiza.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/domains/tramicore/flujosOperativosSuiza.service.ts), [excel.service.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/modules/reportes/excel.service.ts) y [generar-documentos-oficiales-muestra.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/backend/src/tools/generar-documentos-oficiales-muestra.ts) (`4` PDFs de muestra regenerados).
  - **PDFs, Excel y Comprobantes Frontend:** neutralizados [generarFutDigital.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/generarFutDigital.ts), [suizaPdfLayout.helper.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/suizaPdfLayout.helper.ts), [excelReportExporter.ts](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/utils/excelReportExporter.ts), [ReciboOficialTesoreriaModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/tesoreria/ReciboOficialTesoreriaModal.tsx), [ReciboPagoPrintable.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/tesoreria/ReciboPagoPrintable.tsx) y [CargoDigitalModal.tsx](file:///c:/Users/Geric/Desktop/WorkSpace/SIGD/frontend/src/components/tramite/CargoDigitalModal.tsx).
  - **Verificación y Despliegue:** `7` suites backend (`54 passed`), `3` suites frontend PDF (`6 passed`), build limpio (`LOCALHOST_3000_API=0`, `BRIDGE_4789=1`) desplegado en Oracle Cloud (`sigd_prod_app` imagen `2d289016ebe9`, `/health`=`ok`, `/ready`=`READY`).
