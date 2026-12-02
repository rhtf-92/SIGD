# Tesorería SIGD · Informe de arquitectura e implementación

## Alcance y fuente

El módulo se integra en la aplicación React/Vite existente (`frontend`) y en la API Express/PostgreSQL (`backend`). Reutiliza el tarifario institucional existente en `sigd_tesoreria.tarifa_tupa`, el historial `sigd_tesoreria.pago_evento`, la auditoría, el outbox de notificaciones, la Casilla Electrónica y los adjuntos documentales de SIGD.

La fuente de trabajo disponible es el catálogo ya versionado `frontend/src/data/tupaUcayali2026.ts` y la transcripción local `backend/knowledge/asistente/tupa-2026.md`; no se encontró el PDF original dentro de este checkout. El catálogo local contiene 77 códigos únicos (44 ACA, 15 PRO y 18 BIE). La tabla tarifaria mantiene filas adicionales para las variantes (80 filas semilla). La matriz completa, sin repetir importes, está en [matriz-conceptos-rutas.md](./matriz-conceptos-rutas.md).

## Diseño integrado

| Capa | Implementación |
|---|---|
| Tarifario | La tarifa sigue saliendo de la tabla TUPA existente. Los pagos guardan `tarifa_id`, versión, concepto, unidad, importe unitario y total como snapshot. No hay cálculo de porcentajes UIT. ACA-39 y BIE-14 permanecen sin cobro mientras su importe esté en revisión. |
| Registro y revisión | Cada comprobante nace `PENDIENTE_VALIDACION`. El registro no confirma un pago: Tesorería debe cotejar la operación en el registro oficial del medio autorizado. Rechazo y anulación requieren motivo. No se agregaron pasarelas, cuentas bancarias ni integraciones financieras inventadas. |
| Idempotencia | `Idempotency-Key` UUID más hash de la solicitud; reutilizar una clave con contenido distinto se rechaza. Una restricción única evita pagos repetidos por actor/clave y otra evita más de una subsanación por pago rechazado. La unicidad preexistente de medio/número de operación continúa activa. |
| Subsanación | Se crea un asiento nuevo enlazado al pago rechazado; el original y su historial no se reemplazan. CUT, concepto, tarifa, versión e importe original se conservan. |
| Requisitos especiales | ACA-17 obliga a confirmar la consulta de adeudos por separado, sin sumarlos a la matrícula. BIE-05 obliga a indicar el importe y contrato, y a confirmar que ambos fueron cotejados. BIE-07 calcula horas × equipos sobre su unidad TUPA. |
| Comprobantes | Un PDF solo puede asociarse si ya pertenece al mismo CUT. La apertura usa URL prefirmada de corta duración. Un archivo adjunto nunca se toma como comprobante financiero suficiente. |
| Rutas | Hay una configuración separada por tarifa/variante. Los borradores quedan sin activar hasta aprobación de otra persona. Los eventos de configuración son append-only. Guardar/aprobar un borrador no modifica estados de expediente ni ejecuta una derivación. |
| RutaDoc | Antes de iniciar revisión, derivar, elevar a firma, firmar o cerrar, RutaDoc bloquea la actuación si existe un pago enlazado al CUT cuyo último asiento no esté verificado. La subsanación verificada sustituye el estado pendiente de su antecedente para esta comprobación. |
| Consulta pública | La consulta por CUT solo muestra código/concepto, estado de validación y fecha de actualización. No expone importes, referencia de operación, nombres ni adjuntos financieros. La consulta general de expedientes conserva su DTO actual. |
| Notificaciones | Los eventos se guardan en el outbox. La Casilla del titular del expediente recibe el resultado. Los eventos de Tesorería enviados por SSE no incluyen CUT, nombre, importe, motivo ni operación. |
| Reportes | Tarjetas diarias, semanales y mensuales en hora Lima; filtros de CUT/solicitante/código/fecha/estado y agregación por concepto con exportación mediante el modal existente. Los totales verificados incluyen solo pagos conciliados. |

## Permisos

La migración agrega el área `TESORERIA` y el rol `TESORERO`, sin asignarlo automáticamente a ninguna cuenta. `TESORERO` recibe lectura, registro y validación; el administrador técnico conserva lectura y preparación de borradores, pero no el registro ni la validación de pagos. Dirección y Secretaría reciben solo `tesoreria:resultado`. La aprobación de rutas queda sin asignar hasta que la institución otorgue ese permiso en la matriz RBAC.

La API vuelve a verificar cada permiso; ocultar botones en frontend no constituye control de acceso. Además, quien registra un comprobante no puede validarlo. El permiso de resultado devuelve solo los campos mínimos y no permite abrir comprobantes.

## Límite de asociación expediente–concepto

Los expedientes actuales guardan uno de tres identificadores TUPA históricos (`TUPA-01..03`); el catálogo 2026 contiene 77 conceptos internos y no existe una equivalencia institucional entre ambos esquemas. No se inventó dicha relación. Por eso el bloqueo RutaDoc protege cualquier pago que ya esté asociado al CUT, pero no puede afirmar que detecta la ausencia total de un pago cuando el expediente nunca fue vinculado a un concepto. Confirmar la matriz oficial de equivalencias es necesario para activar una regla obligatoria completa por trámite.

De la misma manera, la matriz de rutas deja sus 77 conceptos pendientes de aprobación: el catálogo no define por sí solo el orden interno de cada área. La lista incorpora dependencias, autoridades y requisitos tal como aparecen en el catálogo local, sin traducirlos en secuencias supuestas.

## Migración y datos

`backend/migraciones/28_sigd_tesoreria_integracion.sql` es incremental: agrega columnas, restricciones, índices, tablas de rutas, permisos y rol. No elimina filas ni cambia estados históricos de expedientes o pagos. Los campos nuevos de pagos existentes reciben valores por defecto compatibles; no se afirman verificaciones retroactivas. La migración no se ha ejecutado contra ninguna base de datos.

## Auditoría de seguridad

- Cada operación administrativa de la API valida su permiso RBAC en backend; la interfaz solo oculta acciones y no reemplaza esta protección.
- La cuenta de aplicación conserva escritura solo sobre los campos de revisión del pago. El historial de pagos, eventos y rutas es inmutable o append-only; el servicio usa transacciones, bloqueo de filas e idempotencia para proteger operaciones concurrentes.
- La validación de pago se separa del registro: el mismo usuario no puede verificar su comprobante, y rechazo/anulación requieren motivo. Una función de trigger con `search_path` fijo valida los snapshots tarifarios sin conceder permisos de escritura sobre el tarifario.
- La API pública de resultado devuelve únicamente CUT, código, concepto, estado y fecha. La lectura administrativa de comprobantes entrega una URL prefirmada de corta duración y requiere permiso de Tesorería.
- Los eventos de Tesorería enviados por SSE no incluyen su payload financiero; la notificación de Casilla se dirige a la cuenta asociada al titular del CUT y no incluye importes ni número de operación.
- La aprobación de ruta requiere una persona distinta de quien guardó el borrador. Las rutas no se ejecutan todavía en RutaDoc.

## Validación y limitaciones operativas

En el frontend, `npm run lint`, `npm run typecheck`, `npm run build` y la suite completa pasaron: 63 archivos y 481 pruebas. La interfaz administrativa no se pudo capturar en un navegador real porque este entorno no tiene la API ni PostgreSQL de desarrollo disponibles.

El backend tiene dependencias instaladas de forma incompleta: faltan los ejecutables locales `tsc` y `vitest`. Se verificó la sintaxis TypeScript de los archivos de backend modificados y se ejecutaron 15 pruebas unitarias dirigidas de Tesorería y RutaDoc con el Vitest disponible en el frontend; todas pasaron. No se pudo ejecutar el typecheck semántico ni la suite completa nativa del backend. `docker ps` devolvió acceso denegado al pipe de Docker y no hay `psql`; por eso tampoco se probó ni aplicó la migración. La validación de integración/E2E del backend y las capturas reales quedan pendientes de una base aislada y los servicios locales.

No se desplegó ni se alteró una base de datos real. El módulo no realiza cobros ni conciliación bancaria automática. La comprobación contractual, de adeudos y del pago corresponde a una persona autorizada y queda registrada con actor/fecha. La secuencia de RutaDoc tampoco se activa hasta aprobación y confirmación del mapeo oficial expediente–concepto.
