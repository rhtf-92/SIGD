# Módulo de Tesorería SIGD

## Alcance

- Publica el tarifario institucional TUPA 2026 en `/tarifario-tupa`.
- Registra referencias de comprobantes, concepto, cantidad, pagador y fecha.
- Deja cada pago en `PENDIENTE_VALIDACION`; la recaudación solo cuenta después de una conciliación humana contra el canal oficial.
- Permite rechazar comprobantes y anular pagos verificados con motivo obligatorio.
- Conserva el código, versión y precio aplicado como snapshot inmutable en cada pago.
- No procesa pagos, no consulta cuentas bancarias, no emite comprobantes tributarios y no reemplaza el TUPA aprobado.

## Tarifario y salvaguardas

La semilla TUPA se basa en la transcripción local `backend/knowledge/asistente/tupa-2026.md` de `DIRECCIÓN REGIONAL DE EDUCACIÓN DE UCAYALI.pdf`. Los códigos ACA, PRO y BIE son identificadores internos de SIGD, no códigos oficiales.

- `ACA-39` (Acceso a la información pública) queda en revisión: la fuente muestra S/ 10.50 y S/ 10.00 por hoja.
- `BIE-14` (Patos adultos machos) queda en revisión: la fuente indica S/ 50.00 y S/ 55.00 sin asociar las condiciones.
- `BIE-05` (ambientes para servicio de alimentación) exige importe pactado y referencia contractual.
- Las tarifas se versionan; cambios futuros agregan otra versión. Nunca se actualiza el precio guardado en pagos ya registrados.
- Los roles de Tesorería se habilitan con permisos `tesoreria:leer`, `tesoreria:registrar` y `tesoreria:validar` en la matriz RBAC. `ADMINISTRADOR` recibe los tres y `DIRECTOR` recibe lectura.

## Base de datos

La migración `backend/migraciones/27_sigd_tesoreria.sql` es aditiva y crea el esquema `sigd_tesoreria`, catálogo versionado, pagos, historial append-only, índices, restricciones y permisos mínimos para `sigd_app`. El usuario de aplicación no puede borrar pagos ni reescribir sus datos financieros originales.

El backend no ejecuta migraciones al arrancar. Antes de usar el módulo en una base, revisa el SQL y su huella, prepara una base aislada de prueba y aplica el procedimiento autorizado del repositorio con la cuenta migradora. No uses `MIGRATE_ON_BOOT` ni ejecutes esta migración sobre una base compartida sin aprobación específica.
