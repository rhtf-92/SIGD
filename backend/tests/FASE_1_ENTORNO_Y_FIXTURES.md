# Integración local de SIGD: entorno y fixtures

Estado actualizado después del merge local de `origin/F_BARTRA` en `F_JASTIN`.
Este archivo sustituye el informe preliminar de fase 1, anterior a la autorización de Piero para ejecutar Testcontainers.

## Historial y alcance

- Punto inicial de `F_JASTIN`: `7ec46fd34b6510ec47b4fcf2fca950303418125e`.
- `origin/F_BARTRA` incorporado: `93e5eaa37ba694233ee04492afa78993037b3546`.
- Merge local: `13ff8f2ba5237d3ff09337f96e1611270d834c48`, con ambos commits anteriores como padres. No hubo conflictos manuales ni rebase.
- Los cambios posteriores al merge se prepararon como commits locales; no se ha hecho push.
- La rama remota `F_BARTRA` avanzó después del merge a `5bc273223b74d4f642638586ef9796683fa0e176`. Ese commit no está integrado y sus 45 archivos no se solapan directamente con los 44 archivos locales modificados; la compatibilidad funcional conjunta sigue pendiente de una integración autorizada.
- No se modificaron migraciones históricas, bases persistentes ni volúmenes compartidos.
- El stash `stash@{0}` y la carpeta `SIGD_respaldo_06nov` siguen presentes. El bundle previamente indicado en `C:\Users\USER\Desktop\F_JASTIN_antes_sync.bundle` no se encontró en la revisión final; no se modificó ni eliminó durante esta integración.

## Correcciones preparadas

- El helper de PostgreSQL distingue el puerto 5432 del servidor del puerto efímero del host y conserva las verificaciones de nombre temporal, host, colisiones y marcador criptográfico.
- E2E crea una plantilla PostgreSQL 18 propia, aplica las 25 migraciones canónicas y clona una base por prueba. Los fixtures insertan personas, áreas con código, cuentas, roles, sesiones, TUPA y documentos en las tablas MGD reales.
- Las pruebas RutaDoc de consulta, reversión y migración usan UUID, referencias relacionales vigentes y contenedores propios. La comparación de calendario CoreLink usa las funciones de la migración canónica 11.
- La derivación del router de referencia invoca el servicio oficial RutaDoc, con máquina de estados, auditoría y outbox. La consulta pública expone estado registral y operativo y conserva el apellido completo al enmascarar.
- Las pruebas de base de datos se ejecutan en integración sin condiciones de omisión; el workflow de CI separa backend, frontend y Docker/seguridad en tres jobs independientes. El job Docker construye, ejecuta ambos escaneos Trivy y el smoke aunque fallen las E2E del job backend; conserva el umbral de fallo de seguridad.

## Verificación local

| Comprobación | Resultado |
| --- | --- |
| Backend TypeScript y build | PASS |
| Backend unitarias | PASS: 59 archivos, 653 pruebas, 0 omitidas |
| Backend integración completa | PASS: 10 archivos, 67 pruebas, 0 omitidas |
| Backend test:db | PASS: 4 archivos, 10 pruebas |
| Backend E2E completa | FAIL: 13 archivos pasan; 38 pruebas pasan y 3 fallan en ventanilla/cargo físico |
| Frontend TypeScript, TypeScript M03, build, lint y pruebas | PASS: 58 archivos, 457 pruebas |
| Docker build con Node 24.19 y smoke aislado | PASS: imágenes finales `e94354a3` (backend) y `d025705c` (frontend); PostgreSQL 18, Redis, S3, migrador, backend y frontend saludables; `/ready` y `/login` HTTP 200; limpieza del proyecto `sigdverify1120` completada |
| Trivy 0.76.2 sobre ambas imágenes finales | PASS: 0 hallazgos `CRITICAL,HIGH` en backend y frontend, con análisis de paquetes del sistema y bibliotecas; confirmado también sin `ignore-unfixed` |
| GitHub Actions remoto | El último run publicado (`42163409528`, SHA `7ec46fd`) falló en E2E y omitió Docker/Trivy por dependencia secuencial; el workflow local corregido sigue pendiente de publicación autorizada |

Los tres fallos E2E son `SQLSTATE 42703`: `ventanillaPresencial.service.ts` consulta `sigd_auth.persona.id` y el controlador del cargo físico consulta `p.id`, columnas ausentes en el esquema MGD. Los casos no están desactivados. Se necesita autorización específica del responsable para adaptar ese servicio y controlador funcionales.

El SQL documental `backend/docs/00_corelink/07_vistas_materializadas_mgd.sql` aún usa `id_expediente` BIGINT y no se puede aplicar al MGD vigente. La prueba de paridad usa la migración 11, que contiene las funciones oficiales; el documento analítico requiere revisión de CoreLink antes de desplegar sus vistas.

El primer smoke detectó el montaje `tmpfs` obsoleto de PostgreSQL 18 y el segundo, la inicialización duplicada del bucket S3. Se corrigieron en `docker-compose.smoke.yml` y en el workflow. El tercer intento pasó y desmontó únicamente el proyecto `sigdsmoke1119`.

Trivy 0.76.2 encontró cinco hallazgos del sistema operativo en la primera imagen backend y falló también en frontend bajo el umbral `CRITICAL,HIGH` con `ignore-unfixed`. Se añadió `apk upgrade --no-cache` a las etapas finales de ambos Dockerfiles. La primera reconstrucción completa del backend dejó 14 hallazgos en bibliotecas del `npm` global incluido por la imagen base (`brace-expansion` 5.0.6, `ip-address` 10.2.0, `tar` 7.5.16 y `undici` 6.26.0). El servicio no requiere ese ejecutable en producción: el Dockerfile ahora lo retira después de instalar dependencias y arranca directamente con Node. Una reconstrucción y escaneo nuevos dieron cero hallazgos altos/críticos en ambas imágenes; el escaneo adicional sin `ignore-unfixed` también dio cero. No se desactivó Trivy ni se redujo su umbral. El constructor temporal propio quedó detenido y se conservaron los volúmenes. No se ordenó detener, reiniciar ni eliminar servicios SIGD compartidos.

El contenedor compartido `sigd_backend` ya mostraba reinicios antes de la reconstrucción. Sus registros recientes indican que arranca con `MIGRATE_ON_BOOT=true`, valor rechazado por `runtime-safety.ts`. El `docker-compose.yml` actual define `false`; la configuración del contenedor existente es anterior o externa a ese archivo. No se intervino ese contenedor.

No se configuró un comando de lint en `backend/package.json`; por tanto, no se afirma un resultado de lint del backend. Tampoco hay ejecución remota de GitHub Actions mientras no se publique la rama.
