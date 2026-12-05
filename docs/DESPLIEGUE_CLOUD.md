# Guía de Despliegue en la Nube (Cloud) — SIGD IESTP Suiza

Esta guía te explica exactamente cómo publicar el sistema SIGD en Internet con **HTTPS real** en dos modalidades:

- **Opción A — Render.com (Gratis, sin tarjeta de crédito, ideal para exponer al profesor hoy)**
- **Opción B — VPS Cloud con Docker (AWS EC2, DigitalOcean, Azure o Railway 24/7 con dominio propio)**

---

## Opción A — Despliegue Gratis en Render.com (Paso a Paso)

Render leerá el archivo [`render.yaml`](../render.yaml) y [`Dockerfile.cloud`](../Dockerfile.cloud) y levantará automáticamente:
1. Base de datos **PostgreSQL** (`sigd-db`)
2. Servidor Web unificado (**Frontend React + API Backend Node.js**) en una URL `https://sigd-suiza.onrender.com`
3. Todas las migraciones SQL (`01`..`23`, incluido el catálogo TUPA completo) y los 6 usuarios de demostración.

### Paso 1: Sube tus cambios a GitHub
En la carpeta del proyecto (`c:\Users\User\Desktop\Matias\SIGD`), abre PowerShell o terminal y sube tu rama actual a GitHub:

```powershell
git add .
git commit -m "feat: casilla completa, lector DNIe y despliegue Cloud"
git push origin F_MATIAS
```
*(Si prefieres desplegar desde `main`, fusiona `F_MATIAS` en `main` o elige la rama `F_MATIAS` en Render).*

### Paso 2: Crea tu cuenta en Render y conecta el Blueprint
1. Entra a **https://render.com** y haz clic en **Get Started for Free** -> **Continue with GitHub**.
2. Ya dentro del panel de Render, haz clic arriba a la derecha en **New +** -> **Blueprint**.
3. Selecciona tu repositorio **`rhtf-92/SIGD`** (si no aparece, autoriza a Render a leer tus repositorios de GitHub).
4. En **Branch**, selecciona **`F_MATIAS`** (o `main` si ya la fusionaste).
5. Render detectará `render.yaml` mostrando:
   - Base de datos: `sigd-db`
   - Servicio web: `sigd-suiza`
6. Haz clic en **Apply** (o **Deploy Blueprint**).

### Paso 3: Espera ~5 a 8 minutos y abre tu web en la nube
- Render compilará el Frontend y Backend dentro de Docker y ejecutará las migraciones automáticamente al arrancar.
- Cuando veas el estado verde **Live**, haz clic en tu enlace público (ej. **`https://sigd-suiza.onrender.com`**).

### Cuentas de prueba creadas automáticamente en la nube
*(Creadas porque `SEED_CLOUD_DEMO_USERS` está en `"true"` en `render.yaml`; contraseña por defecto: **`SigdSuiza2026!`**)*

| Usuario | Contraseña | Rol |
|---|---|---|
| `admin` | `SigdSuiza2026!` | `ADMINISTRADOR` |
| `director` | `SigdSuiza2026!` | `DIRECTOR` |
| `mesa_partes` | `SigdSuiza2026!` | `MESA_PARTES` |
| `secretario` | `SigdSuiza2026!` | `SECRETARIO` |
| `especialista` | `SigdSuiza2026!` | `ESPECIALISTA` |
| `ciudadano` | `SigdSuiza2026!` | `CIUDADANO` |

> **Nota sobre el plan gratuito de Render:** si nadie entra durante 15 minutos, Render pone a dormir el servicio para no cobrar. La primera carga tras dormir tarda ~30 segundos; para tu exposición, abre la URL 1 minuto antes de presentar.

### Probar el Lector USB de DNIe desde la URL de Render
El agente local (`dnie-agent/iniciar-agente-dnie.bat`) ya permite peticiones CORS desde `https://*.onrender.com`:
1. Conecta tu lector USB de DNIe en Windows y ejecuta `dnie-agent\iniciar-agente-dnie.bat`.
2. Entra a `https://sigd-suiza.onrender.com/administracion/firma-dnie`.
3. Firma con tu PIN local mientras el PDF final y el código CVD se guardan en la nube.

---

## Opción B — Despliegue en VPS Cloud con Docker (24/7 sin dormirse)

Para un servidor Linux en AWS EC2, Azure VM, DigitalOcean o Google Cloud con Docker instalado:

1. Copia `.env.prod.example` a `.env.prod` y cambia todas las contraseñas, el dominio (`SIGD_DOMAIN`) y `AUTH_JWT_SECRET`.
2. Apunta el registro DNS (`A`) de tu dominio hacia la IP pública del servidor (asegura puertos `80` y `443` abiertos).
3. Levanta toda la arquitectura (`Postgres + Redis + MinIO + Backend + Frontend Nginx + Caddy HTTPS`):

```bash
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build
```

Caddy emitirá y renovará automáticamente el certificado SSL Let's Encrypt para tu dominio.
