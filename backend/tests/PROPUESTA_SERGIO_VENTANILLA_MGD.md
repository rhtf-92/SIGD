# Propuesta para Sergio: ventanilla y cargo físico sobre MGD

**Estado:** propuesta de integración; no aplicada a los servicios funcionales. Los tres casos de `ventanilla-cargo.e2e.test.ts` siguen activos y fallan con SQLSTATE `42703`.

## Contrato verificado

| Tabla | Claves y columnas vigentes |
| --- | --- |
| `sigd_auth.persona` | `id_persona UUID` PK, `tipo`, `id_documento`; no tiene `id`, `numero_documento` ni `estado`. `persona_natural.id_persona` referencia esa PK. |
| `sigd_doc.tipo_tramite_tupa` | `tipo_tramite_id UUID` PK, `codigo`, `denominacion`, `unidad_organica`, `plazo_dias`, `vigente`; no tiene `id_tipo_tramite_tupa` ni `activo`. |
| `sigd_tra.expediente` | `expediente_id UUID` PK, `codigo_expediente`, `numero`, `tipo_documental_id`, `solicitante_id`, `estado`, `fecha_radicacion`; la migración 10 añade `tipo_tramite_id`, `fecha_envio_real`, `fuera_de_horario`, `correo_notificacion`, `nombre_solicitante`, `total_folios`. |
| `sigd_doc.expediente` | `expediente_id UUID` PK, `tipo_tramite_id` obligatorio, `codigo_expediente`, `asunto`, `solicitante_id`, `area_actual_id`. |
| `sigd_tra.tramite` | `expediente_id UUID` único, `asunto`, `estado`. |
| `sigd_tra.asiento_registro` | `expediente_id UUID`, `asunto`, `remitente_id`, `canal_ingreso = 'MESA_PRESENCIAL'`, `fecha_ingreso`, `anulado`. |

Fuentes: migraciones canónicas `02_sigd_auth.sql`, `04_sigd_doc.sql`, `05_sigd_tra.sql` y `10_sigd_virtual.sql`. La migración 10 exige un adjunto **real** solamente cuando `sigd_tra.expediente.tipo_tramite_id IS NOT NULL`. No existe `sigd_tra.documento_adjunto`; `sigd_doc.documento_adjunto` exige metadatos S3 y `sha256` del archivo real. Un PDF ficticio con `storage_path = NULL` no satisface ese contrato.

## Cambio propuesto en `ventanillaPresencial.service.ts`

1. Resolver el DNI mediante `persona.id_documento`, `persona.tipo = 'NATURAL'` y la relación con `persona_natural`. Devolver `id_persona: string`; retirar el filtro `estado`, columna ausente.
2. Validar TUPA con `tipo_tramite_id = $1::uuid AND vigente`.
3. Conservar `CutService.generar(...)` dentro de la transacción. Obtener el `tipo_documental_id` de `sigd_doc.tipo_documento` para `codigo = 'SOLICITUD' AND vigente`.
4. Insertar en `sigd_tra.expediente` los campos canónicos: `expediente_id`, `codigo_expediente = cut`, `numero = cut`, `dni_solicitante`, `tipo_documental_id`, `solicitante_id`, `fecha_radicacion = horario.radicacionLegal`, `fecha_envio_real = horario.envioReal`, `fuera_de_horario`, `nombre_solicitante`, `correo_notificacion` y `total_folios`. Dejar `tipo_tramite_id` nulo en esta tabla **solo si Sergio confirma** que el flujo físico se distingue del virtual mediante `asiento_registro.canal_ingreso`; guardar siempre el TUPA en `sigd_doc.expediente`.
5. Con el mismo UUID y transacción, insertar `sigd_doc.expediente`, `sigd_tra.tramite` y `sigd_tra.asiento_registro` con `canal_ingreso = 'MESA_PRESENCIAL'` y `remitente_id = idPersona`.
6. Retirar el `INSERT INTO sigd_tra.documento_adjunto` inexistente. Registrar un adjunto digital únicamente si se recibió, verificó y almacenó un archivo real; no introducir un PDF o almacenamiento simulado para obtener PASS.

## Cambio propuesto en `tramites.controller.ts`

Para `GET /tramites/ventanilla/cargo/:cut`, consultar `e.codigo_expediente AS cut`, `e.nombre_solicitante`, `e.total_folios`, `e.fecha_envio_real`, `p.id_documento AS numero_documento` desde `sigd_tra.expediente e`, enlazando `p.id_persona = e.solicitante_id` y un asiento `a.expediente_id = e.expediente_id` con `a.canal_ingreso = 'MESA_PRESENCIAL' AND NOT a.anulado`; leer `a.asunto`. Filtrar por `e.codigo_expediente = $1`. Conservar 404 para un CUT inexistente o sin asiento físico. Alinear el hash del ticket GET con el hash emitido en POST usando el instante persistido, o persistir ese hash: hoy POST y GET aplican fórmulas distintas.

El catálogo `GET /tramites/tupa` del mismo controlador también usa columnas anteriores (`id_tipo_tramite_tupa`, `codigo_tupa`, `activo`, entre otras). Sergio debe adaptar su `SELECT` a `tipo_tramite_id`, `codigo`, `vigente`, `plazo_dias` y `unidad_organica`, manteniendo los alias `id`, `denominacion` y `unidad_organica` consumidos por el frontend.

## Avance posterior de F_BARTRA

El commit remoto `5bc273223b74d4f642638586ef9796683fa0e176` (posterior al merge local autorizado) ya adapta las columnas del catálogo TUPA y del `GET` de cargo en `tramites.controller.ts`: utiliza `tipo_tramite_id`, `codigo_expediente`, `p.id_persona`, `p.id_documento` y obtiene el asunto de `sigd_tra.tramite`. Aún no está integrado en `F_JASTIN`; no se debe duplicar esa parte al coordinar la integración. Su consulta del cargo no comprueba el asiento físico y no resuelve la discrepancia entre los hashes de POST y GET. El servicio `ventanillaPresencial.service.ts` sigue usando el esquema anterior en ambas ramas.

Ese commit modifica 45 archivos y ninguno coincide directamente con los 44 archivos locales cambiados en esta fase. La ausencia de solapamiento de archivos no demuestra compatibilidad de comportamiento: tras una integración autorizada harán falta TypeScript, integración, E2E y una nueva revisión de los contratos de consulta pública y radicación.

## Validación requerida tras la coordinación

- E2E de ventanilla/cargo: 3/3 PASS sin cambiar expectativas.
- Suite E2E completa: conservar los 38 casos previos y alcanzar 41/41.
- TypeScript, build e integración de backend, incluidos CUT, consulta pública y RutaDoc.
- Confirmar con Sergio la regla de adjunto y el identificador persistente del cargo físico antes de aplicar el parche funcional.
