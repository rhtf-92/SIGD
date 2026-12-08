# Guía Completa Paso a Paso — Subir SIGD a la Web 24/7 Gratis en Oracle Cloud Always Free

Esta guía te lleva desde cero hasta tener **SIGD funcionando en la web con HTTPS automático, base de datos persistente, almacenamiento S3 persistente, correo SMTP y firma DNIe**, pagando **S/ 0.00/mes** en un servidor privado de **Oracle Cloud Always Free (ARM)**.

---

## Parte 1 — Subir tus cambios actuales a GitHub

Antes de crear o entrar al servidor, tus últimos cambios en `B_GERIC` deben estar en tu repositorio de GitHub:

1. Abre PowerShell en `c:\Users\Geric\Desktop\WorkSpace\SIGD` y verifica que no se suba ningún secreto:
   ```powershell
   git status
   ```
   *(Comprueba que `.env`, `.env.lab` y `.env.oracle` **NO** aparezcan en la lista.)*
2. Haz el commit y súbelo a GitHub:
   ```powershell
   git add -A
   git commit -m "chore(prod): hardening, migraciones portables M01-M84 y despliegue Oracle Cloud"
   git push origin B_GERIC
   ```

---

## Parte 2 — Crear tu cuenta y Servidor Gratis en Oracle Cloud

### 2.1 Registro en Oracle Cloud Free Tier
1. Ingresa a [oracle.com/cloud/free](https://www.oracle.com/cloud/free/) y crea una cuenta.
2. **Región principal recomendada (Home Region):** elige **Santiago (Chile)** o **São Paulo (Brasil)** por menor latencia desde Perú *(si al crear el servidor sale falta de capacidad, puedes elegir **US East - Ashburn**)*.
3. **Tarjeta de verificación:** usa una tarjeta física Visa/Mastercard habilitada para compras internacionales por internet. Oracle realiza un cargo temporal de ~US\$ 1 para verificar identidad y lo revierte automáticamente. **Nunca actualiza a cuenta de pago a menos que tú lo pidas manualmente.**

### 2.2 Crear la Máquina Virtual (`Always Free`)
1. En el menú lateral de Oracle Cloud: **Compute → Instances → Create instance**.
2. Configura exactamente lo siguiente (verifica siempre la etiqueta **Always Free Eligible**):
   * **Name:** `sigd-iestp-suiza`
   * **Image and shape → Image:** **Ubuntu 24.04** (o 22.04 LTS)
   * **Image and shape → Shape:** haz clic en *Change shape* → **Ampere (ARM)** → `VM.Standard.A1.Flex`
     * **OCPUs:** `2` *(gratis hasta 4)*
     * **Memory (RAM):** `12 GB` *(gratis hasta 24 GB — con 2 OCPU / 12 GB SIGD vuela)*
   * **Primary VNIC / Networking:** asegúrate de marcar **Assign a public IPv4 address**.
   * **Add SSH keys:** deja **Generate a key pair for me** y haz clic en **Save private key** (guárdala en tu PC, ej. `C:\Users\Geric\.ssh\oracle-sigd.key`).
   * **Boot volume:** marca *Specify a custom boot volume size* y pon **`100` GB** (gratis hasta 200 GB en total).
3. Haz clic en **Create** y espera 1–2 minutos a que aparezca la **Public IP address** (ej. `144.22.xxx.xxx`).

---

## Parte 3 — Abrir puertos HTTP/HTTPS (80 y 443) en Oracle Cloud

> **Muy importante:** Oracle bloquea puertos en **dos lugares** (en la nube y dentro de Ubuntu). Debes habilitar ambos.

### 3.1 En el panel web de Oracle Cloud (VCN Security List)
1. En la página de tu instancia, haz clic en tu **Subnet** (ej. `subnet-...`).
2. Entra a su **Default Security List → Ingress Rules → Add Ingress Rules**.
3. Agrega estas dos reglas:
   * **Regla 1 (HTTP):** Source CIDR `0.0.0.0/0` · IP Protocol `TCP` · Destination Port Range `80`
   * **Regla 2 (HTTPS):** Source CIDR `0.0.0.0/0` · IP Protocol `TCP` · Destination Port Range `443`

---

## Parte 4 — Dominio Público HTTPS Gratis en 2 minutos (DuckDNS)

Para tener candado HTTPS válido gratis (`Let's Encrypt` con Caddy):
1. Entra a [duckdns.org](https://www.duckdns.org) e inicia sesión (con GitHub o Google).
2. Crea un subdominio libre, por ejemplo: **`sigd-suiza`** (quedará `sigd-suiza.duckdns.org`).
3. En **current ip**, pega la **IP pública** de tu VM de Oracle Cloud y pulsa **update ip**.

---

## Parte 5 — Instalar Docker y Levantar SIGD en la VM

### 5.1 Conéctate por SSH desde tu PC (PowerShell)
```powershell
icacls "$env:USERPROFILE\.ssh\oracle-sigd.key" /inheritance:r /grant:r "$($env:USERNAME):(R)"
ssh -i "$env:USERPROFILE\.ssh\oracle-sigd.key" ubuntu@TU_IP_PUBLICA
```

### 5.2 Abrir puertos 80 y 443 dentro del firewall de Ubuntu
Una vez conectado dentro de Ubuntu, ejecuta:
```bash
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
sudo netfilter-persistent save
```

### 5.3 Instalar Docker y Docker Compose en Ubuntu
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
newgrp docker
docker --version
docker compose version
```

### 5.4 Clonar el proyecto y configurar `.env.oracle`
```bash
git clone -b B_GERIC https://github.com/TU_USUARIO/SIGD.git
cd SIGD
cp .env.oracle.example .env.oracle
```

Genera 2 claves JWT/QR aleatorias seguras de 64 caracteres para pegarlas en `.env.oracle`:
```bash
echo "JWT: $(openssl rand -hex 32)"
echo "QR:  $(openssl rand -hex 32)"
```

Edita `.env.oracle`:
```bash
nano .env.oracle
```
Completa todos los campos (`PUBLIC_DOMAIN=sigd-suiza.duckdns.org`, contraseñas para Postgres/Redis/MinIO sin `@:/`, tus secretos `openssl` y tu `SMTP_USER` / `SMTP_PASSWORD` de Gmail App Password). Guarda con `Ctrl+O`, `Enter`, `Ctrl+X`.

### 5.5 Construir y encender todo el sistema
```bash
docker compose --env-file .env.oracle -f docker-compose.oracle.yml up -d --build
```
*(La primera compilación tarda ~4–6 minutos).*

Verifica el arranque de migraciones (`M01..M84`) y el estado:
```bash
docker logs -f sigd_prod_app
```
Cuando veas `SIGD Backend escuchando en http://0.0.0.0:3000` (y `sigd_prod_caddy` arriba), entra a **`https://sigd-suiza.duckdns.org`** en tu navegador.

---

## Parte 6 — Crear tu Primer Superadministrador en Producción

En el servidor Ubuntu (dentro de la carpeta `SIGD`), ejecuta reemplanzando con tus datos reales:

```bash
docker exec -it \
  -e BOOTSTRAP_ADMIN_USER="admin.iestp" \
  -e BOOTSTRAP_ADMIN_EMAIL="soporte@iestp-suiza.edu.pe" \
  -e BOOTSTRAP_ADMIN_PASSWORD="ClaveSuperSegura_2026!" \
  -e BOOTSTRAP_ADMIN_DNI="12345678" \
  -e BOOTSTRAP_ADMIN_NOMBRE="Administrador General SIGD" \
  sigd_prod_app node dist/src/tools/bootstrap-superadmin.js
```

Ya puedes iniciar sesión en **`https://sigd-suiza.duckdns.org/login`** y crear desde **Administración → Usuarios** a los directivos, secretarios, operadores de Mesa de Partes y Tesorería del instituto.

---

## Parte 7 — Uso diario: Firma DNIe, Actualizaciones y Respaldos

### Firma digital con DNIe desde la web
* Cada directivo o firmante conecta su lector USB (HID Omnikey 4510 / Bit4id) en **su propia PC Windows** donde corre su puente local (`127.0.0.1`) o Refirma.
* Como `sigd_prod_app` autoriza explícitamente `connect-src http://127.0.0.1:* http://localhost:*` en su CSP y corre sobre **HTTPS real**, el navegador en Windows puede hablar con el lector USB del firmante y enviar el PDF firmado con PAdES al servidor en Oracle Cloud.

### Cómo actualizar SIGD cuando hagas cambios nuevos
```bash
cd ~/SIGD
git pull origin B_GERIC
docker compose --env-file .env.oracle -f docker-compose.oracle.yml up -d --build
```
*(Tus datos de PostgreSQL y tus PDFs en MinIO viven en volúmenes persistentes y no se pierden al reconstruir).*

### Cómo sacar respaldo rápido de la Base de Datos
```bash
docker exec sigd_prod_postgres pg_dump -U postgres -d sigd_suiza -Fc > "backup_sigd_$(date +%F).dump"
```
