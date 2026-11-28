# Guía de Integración Técnica: Módulo Catálogo Institucional TUPA (IESTP Suiza)

**Origen:** Rama `B_RIQUELMER`  
**Destino (PR):** Rama `F_CRISTIAM` (`main` intacta)  
**Ámbito:** OrganiCore / Tablas Maestras → Catálogos Institucionales (TUPA)

---

## 1. Resumen de Funcionalidades Transferidas

1. **Catálogo TUPA Unificado y Versionado (PostgreSQL):**
   - Gestión de ediciones anuales (`2026`, `2027`, etc.) y revisiones continuas (`V1`, `V2`, `V3`, ...) mediante `pg_advisory_xact_lock`.
   - Flujo completo de borradores (`BORRADOR`, `EN_REVISION`, `PENDIENTE_APROBACION`, `DESCARTADO`) y publicaciones inmutables (`PUBLICADO`, `HISTORICO`, exponiendo `PUBLICADO_VIGENTE` dinámicamente).
   - Creación, edición, retiro lógico y restauración de conceptos (Procedimientos Administrativos y Bienes/Servicios Productivos), calculadora de % UIT y preservación íntegra de los `72` conceptos oficiales (`TUPA 2026-V1`, `R.D. N.° 048-2026-IESTP-SUIZA`).
   - Preparación criptográfica de publicación (SHA-256 + HMAC) y publicación oficial con Resolución Directoral.
   - Descarte lógico de borradores con motivo obligatorio, usuario, timestamp y registro de auditoría WORM sin alterar la correlatividad de versiones.
   - Comparador avanzado multiversión entre ediciones del mismo año o años distintos.
   - Historial de publicaciones e historial/auditoría WORM inmutable.
2. **Exportación Documental Coherente (PDF y Excel) y UTF-8:**
   - Exportación institucional PDF (`pdf-lib` + logo IESTP Suiza) y Excel (`exceljs` en 4 hojas: `Identificación del Catálogo`, `Procedimientos Administrativos`, `Bienes y Servicios Productivos`, `Catálogo Completo Unificado`).
   - Coherencia estricta de metadatos según el registro seleccionado (borrador, en revisión, publicado vigente o histórico) sin arrastrar resoluciones de otras ediciones ni marcar borradores como oficiales.
   - Codificación UTF-8 garantizada en conexiones PostgreSQL (`SET client_encoding TO 'UTF8'` en [database.ts](../../src/database.ts)), normalización Unicode NFC en backend y exposición de `Content-Disposition` en [cors.middleware.ts](../../src/middleware/cors.middleware.ts).

---

## 2. Dependencias Requeridas

En `backend/package.json` se incorporaron:
- `exceljs` (`^4.4.0`)
- `@types/exceljs` (`^0.5.3`)

Ejecutar en `backend/` tras integrar el PR:

```bash
npm install
```

---

## 3. Migraciones SQL y Reversión

### Orden recomendado de ejecución sobre una BD con el esquema base de `F_CRISTIAM`
*(Nota: `11`, `13`, `14` y `16` añaden valores al ENUM `catalogo_operacion_auditoria` y `14` inserta auditoría inicial; ejecutar cada archivo con `psql -v ON_ERROR_STOP=1 -f <archivo>` o en transacciones separadas).*

1. `backend/migraciones/08_sigd_catalogo_institucional.sql` — Tablas base de catálogo editable, versiones, auditoría y triggers de inmutabilidad.
2. `backend/migraciones/09_sigd_catalogo_institucional_seguridad.sql` — Privilegios de mínimo privilegio para `sigd_app`.
3. `backend/migraciones/10_sigd_catalogo_institucional_rbac.sql` — Permisos RBAC base `CATALOGO_*` para `ADMINISTRADOR` y `DIRECTOR`.
4. `backend/migraciones/11_sigd_catalogo_versionado_completo.sql` — Snapshots inmutables `catalogo_publicacion` y `catalogo_publicacion_item`.
5. `backend/migraciones/12_sigd_catalogos_independientes.sql` — Independencia por `codigo_catalogo` (`TUPA` / `SUIZA-BSP`) y unicidad vigente.
6. `backend/migraciones/13_sigd_catalogo_versionado_anual_y_continuo.sql` — Borradores (`catalogo_borrador`), preparaciones HMAC y enums de exportación/versionado.
7. `backend/migraciones/14_sigd_tupa_unificado_documento_oficial.sql` — Carga limpia UTF-8 de los `72` conceptos oficiales (`39` procedimientos + `33` bienes y servicios productivos) de `TUPA 2026-V1`.
8. `backend/migraciones/16_sigd_catalogo_descarte_borrador.sql` — Columnas auditables y enum `DESCARTAR_BORRADOR`.
9. `backend/migraciones/17_sigd_catalogo_rbac_auditoria.sql` — Permiso `CATALOGO_AUDITORIA_LEER` y asignación compatible con `ADMINISTRADOR`, `DIRECTOR` y `SUPER_ADMIN`.

*(La numeración omite `15` intencionalmente porque correspondía a Sedes Institucionales, ya implementadas en `F_CRISTIAM` mediante `04_sigd_org_tabla_maestra.sql`.)*

### Reversión disponible
- `backend/migraciones/rollback/12_sigd_catalogos_independientes_down.sql` se ubica en `rollback/` para evitar que el runner automático la ejecute tras el despliegue.

---

## 4. Permisos RBAC Necesarios

- `CATALOGO_ADMIN_LEER`
- `CATALOGO_CONCEPTO_CREAR`
- `CATALOGO_METADATOS_EDITAR`
- `CATALOGO_VERSION_CREAR`
- `CATALOGO_PUBLICACION_GESTIONAR`
- `CATALOGO_ESTADO_GESTIONAR`
- `CATALOGO_AUDITORIA_LEER`

Los permisos se asignan automáticamente en las migraciones `10` y `17` sin modificar usuarios existentes.

---

## 5. Verificación Post-Integración

```bash
# Backend
cd backend
npm run typecheck
npm run build
npx vitest run --config vitest.unit.config.ts --configLoader runner tests/unit/domains/organicore/catalogoInstitucional.service.spec.ts tests/unit/domains/organicore/catalogoVersionadoAnual.service.spec.ts tests/unit/domains/organicore/catalogoTupa33.data.spec.ts

# Frontend
cd ../frontend
npm run typecheck
npm run build
npx vitest run tests/unit/components/CatalogoSubcomponents.test.tsx tests/unit/components/CatalogoTupaCompleto.test.tsx
```

En la UI: ingresar a **Administración → Tablas Maestras** (pestaña **Catálogos Institucionales**) o directamente a `/administracion/catalogo-tupa`.
