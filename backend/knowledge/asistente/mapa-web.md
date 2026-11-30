# Mapa de la web SIGD - IESTP "Suiza"

El SIGD es una aplicación web de una sola página (SPA). Este mapa describe las rutas públicas y privadas reales para que el asistente oriente al usuario hacia la pantalla correcta.

## Rutas públicas (no requieren iniciar sesión)

- `/` — Página de inicio: presenta el SIGD, sus módulos y accesos rápidos.
- `/login` — Inicio de sesión para personal y ciudadanos registrados.
- `/registro` — Registro Ciudadano: crea la cuenta y la Casilla Electrónica, con consentimiento de la Ley N° 29733.
- `/consulta` y `/consulta/:cut` — Consulta Pública: permite ver el estado y los movimientos de un expediente usando el CUT (formato EXP-AAAA-XXXXXX).
- `/validador-cvd` — Validador Público CVD: verifica la autenticidad de un documento firmado escaneando el QR o ingresando el Código de Verificación Digital.
- `/acceso-denegado` — Aviso cuando el usuario no tiene permisos para una sección.

## Mesa de Partes y trámites

- `/tramite` — Página de trámites: explica y enlaza la Mesa de Partes Virtual y la Ventanilla Presencial.
- `/tramite/mesa-partes-virtual` (también `/mesa-partes`) — Mesa de Partes Virtual (requiere sesión): asistente de radicación en 4 pasos. Al confirmar genera el CUT y el cargo digital.
- `/tramite/ventanilla-presencial` (también `/ventanilla`) — Ventanilla Presencial (requiere sesión y rol operador): registra la recepción física de documentos en días hábiles, con corte a las 16:30 hrs.

## Casilla y seguimiento

- `/casilla` y `/casilla-electronica` — Casilla Electrónica: notificaciones, acuses y cargos del ciudadano.
- `/expedientes` — Bandeja de expedientes (requiere sesión y permiso del módulo Expedientes).
- `/expedientes/:id` y `/expedientes/:id/seguimiento` — Seguimiento de un expediente (requiere sesión).
- `/reportes` y `/reportes/dashboard` — Dashboard ejecutivo de reportes (requiere permiso del módulo Reportes).

## Firma y validez legal

- `/flujo-validez-legal` — Flujo de validez legal (requiere permisos EXPEDIENTE_LEER o FIRMA_FIRMAR).
- `/flujo-validez-legal/firma` — Pasarela de firma digital Refirma (requiere sesión y permiso de Documentos).
- `/flujo-validez-legal/visor-cvd` — Visor interno de CVD (requiere permisos EXPEDIENTE_LEER o FIRMA_FIRMAR).
- `/flujos/titulacion` — Flujo de titulación académica (requiere permiso del módulo Expedientes).
- `/flujos/proyector-resoluciones` — Proyector de resoluciones (requiere permiso del módulo Expedientes).

## Administración

- `/administracion` — Hub de administración (requiere permiso del módulo Administración).
- `/administracion/usuarios` — Directorio y gestión de usuarios.
- `/administracion/roles-permisos` — Matriz de roles y permisos.
- `/administracion/auditoria` — Bitácora de auditoría.
- `/administracion/tablas-maestras` — Tablas maestras institucionales.
- `/administracion/organigrama` — Organigrama institucional.
- `/administracion/calendario-laboral` — Calendario laboral y feriados.
- `/administracion/seguridad` — Políticas de seguridad (solo SUPER_ADMIN).

## Cómo orientar al usuario

- Si el usuario pregunta cómo presentar un trámite, indícale `/tramite` o `/tramite/mesa-partes-virtual`.
- Si quiere revisar el estado, indícale `/consulta` con su CUT.
- Si espera una notificación, indícale `/casilla`.
- Si quiere validar un documento, indícale `/validador-cvd`.
- Si pregunta por firma digital, indícale `/flujo-validez-legal` o `/flujo-validez-legal/firma`.
- Si una ruta requiere sesión o permisos, adviértelo antes de sugerirla.
