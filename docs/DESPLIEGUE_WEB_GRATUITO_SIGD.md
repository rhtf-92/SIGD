# Guía de Despliegue Web 100% Gratuito — SIGD IESTP "Suiza"

Esta guía explica cómo publicar **SIGD completo en la web con HTTPS (24/7, S/ 0/mes y sin tarjeta de crédito)**, conservando base de datos persistente, sesiones seguras en Redis, PDFs persistentes en S3, envío de correos y soporte para firma digital DNIe en la PC del firmante.

---

## Arquitectura Web Gratuita Recomendada

| Capa | Servicio Gratis (Sin Tarjeta) | Rol en SIGD |
| :--- | :--- | :--- |
| **App Web (Backend + Frontend)** | **Render** (Web Service Docker, plan `free`) | Ejecuta Express + React SPA compilado (`Dockerfile`). |
| **Base de Datos** | **Neon** (`PostgreSQL 16/17`, tier gratuito) | No vence a los 30 días (a diferencia de la BD free de Render). |
| **Redis (Sesiones Firma / Rate Limit)** | **Upstash** (Redis serverless, tier gratuito) | Aporta `REDIS_URL` (`rediss://...`) exigida por SIGD en producción. |
| **Almacenamiento de PDFs (S3)** | **Supabase Storage** (Protocolo S3, 1 GB gratis) | Persiste FUTs, cargos, boletas y documentos firmados aunque Render reinicie. |
| **Correos** | **Gmail SMTP (App Password)** | Envío de códigos OTP de Mesa de Partes, cargos FUT y boletas verificadas. |
| **Mantener activo (opcional)** | **UptimeRobot** (plan gratuito) | Ping cada 10–14 min a `https://TU-APP.onrender.com/health` para evitar *cold-starts*. |

> **Alternativa sin *cold-starts* (si dispones de tarjeta solo para verificación):** un VPS **Oracle Cloud Always Free (ARM)** corriendo `docker-compose.prod.yml` directamente.

---

## Paso 1 — Crear los 3 servicios externos gratuitos

### 1.1 PostgreSQL en Neon
1. Crea un proyecto gratuito en Neon (PostgreSQL 16+).
2. Copia el **Connection String** (con `sslmode=require`), por ejemplo:
   `postgresql://usuario:clave@ep-xxxxx.us-east-2.aws.neon.tech/neondb?sslmode=require`

### 1.2 Redis en Upstash
1. Crea una base Redis gratuita en Upstash.
2. Copia la URL TLS (`rediss://default:TOKEN@xxxx.upstash.io:6379`).

### 1.3 Almacenamiento S3 en Supabase Storage
1. Crea un proyecto gratuito en Supabase → **Storage** → crea el bucket **`sigd-expedientes`** (privado).
2. Ve a **Project Settings → Storage → S3 Access Keys** y genera una clave:
   - `S3_ENDPOINT`: `https://<PROJECT_REF>.supabase.co/storage/v1/s3`
   - `S3_REGION`: la región de tu proyecto (ej. `us-east-1` o `sa-east-1`)
   - `S3_BUCKET`: `sigd-expedientes`
   - `S3_ACCESS_KEY` y `S3_SECRET_KEY`: credenciales generadas
   - `S3_FORCE_PATH_STYLE`: `true`

---

## Paso 2 — Desplegar en Render (`render.yaml`)

1. Sube la rama actualizada a tu repositorio GitHub.
2. En Render → **New + → Blueprint** (o **Web Service → Docker** apuntando al `Dockerfile` raíz).
3. Completa las variables de entorno en Render:
   - `DATABASE_URL` = *(URL de Neon)*
   - `DB_SSL` = `true`
   - `REDIS_URL` = *(URL `rediss://` de Upstash)*
   - `SIGD_MIGRATION_PROFILE` = `PRODUCTION_2026_V1`
   - `MIGRATE_ON_BOOT` = `true` *(ejecuta automáticamente M01..M84 al primer arranque)*
   - `STORAGE_DRIVER` = `s3` y `DISABLE_S3` = `false`
   - `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET=sigd-expedientes`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_FORCE_PATH_STYLE=true`
   - `CORS_ORIGIN`, `FRONTEND_URL`, `HOST_PUBLICO` = `https://<tu-servicio>.onrender.com`
   - `REFIRMA_HOSTS_PERMITIDOS` = `<tu-servicio>.onrender.com`
   - `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_SECURE=true`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`

Al arrancar por primera vez, el sistema ejecutará de forma automática todas las migraciones (**M01 a M84**), importará los **72 procedimientos TUPA 2026** y verificará `/health` y `/ready`.

---

## Paso 3 — Crear el primer Superadministrador en Producción

Desde tu PC (o Render Shell) con las credenciales reales del administrador del instituto:

```powershell
$env:DATABASE_URL="postgresql://..."
$env:DB_SSL="true"
$env:BOOTSTRAP_ADMIN_USER="admin.iestp"
$env:BOOTSTRAP_ADMIN_EMAIL="soporte@iestp-suiza.edu.pe"
$env:BOOTSTRAP_ADMIN_PASSWORD="CambiaEstaClaveSegura_2026!"
$env:BOOTSTRAP_ADMIN_DNI="12345678"
$env:BOOTSTRAP_ADMIN_NOMBRE="Administrador General SIGD"
npm --prefix backend run bootstrap:admin
```

Con esa cuenta ya puedes ingresar por `/login` y crear desde el panel de Administración los usuarios reales de Dirección, Secretaría Académica, Mesa de Partes, Tesorería y Coordinaciones.

---

## Paso 4 — ¿Cómo funciona la firma digital con DNIe desde la web?

El servidor web corre en Linux en la nube, mientras que **el lector físico USB (HID Omnikey 4510 / Bit4id) siempre se conecta a la PC Windows del directivo o firmante**:

1. El backend web entrega la política `Content-Security-Policy` habilitando conexiones locales hacia `http://127.0.0.1:*` y `http://localhost:*`.
2. El firmante abre su navegador en la PC Windows donde está conectado el lector DNIe y activo el agente local (puente `127.0.0.1` o Refirma).
3. El sistema prepara el PDF en el servidor, lo firma localmente con el certificado del DNIe en el equipo del firmante y envía de vuelta el PDF firmado (PAdES) para almacenamiento inmutable en S3 y generación del CVD verificable en `/validador-cvd`.
