# Agente Local Windows para Lector USB de DNI Electrónico (DNIe — RENIEC)

Este agente puente permite que el portal web SIGD (**http://localhost:5173/administracion/firma-dnie**) detecte tu lector USB de tarjetas inteligentes en Windows, lea los certificados X.509 de tu DNI electrónico y firme documentos PDF (PAdES-BES) pidiendo tu PIN mediante el diálogo nativo de Windows/RENIEC.

La clave privada **nunca abandona el chip criptográfico del DNIe**.

---

## 1. Requisitos previos en Windows

1. **Conectar tu lector USB de DNIe** (PC/SC) e insertar tu **DNI electrónico**.
2. **Middleware del DNIe / RENIEC:** asegúrate de tener instalado el controlador de tu lector y el Middleware del DNIe peruano (Bit4id / IDEMIA / ReFirma) para que Windows cargue tu certificado en el almacén personal (`Cert:\CurrentUser\My`).
3. **Verificar lectura física en Windows (PowerShell):**
   ```powershell
   certutil -scinfo
   ```
   Si Windows muestra tu lector, la tarjeta insertada y el certificado de firma digital de RENIEC, está listo.

---

## 2. Iniciar el agente puente

Haz doble clic en **`iniciar-agente-dnie.bat`** o ejecuta desde PowerShell en la carpeta `dnie-agent`:

```powershell
dotnet build -c Release
dotnet run -c Release
```

Por defecto escucha únicamente en loopback: `http://127.0.0.1:47890` (puerto configurable con la variable `SIGD_DNIE_PORT`).

---

## 3. Endpoints locales expuestos

- `GET /api/dnie/status` — Estado del servicio Smart Card (`SCardSvr`), lectores USB conectados, presencia de tarjeta/ATR y conteo de certificados.
- `GET /api/dnie/certificates` — Lista los certificados X.509 con clave privada en `CurrentUser\My`, priorizando DNIe RENIEC / tarjetas inteligentes.
- `POST /api/dnie/sign-cms` — Firma bytes en Base64 generando una firma CMS/PKCS#7 SHA-256 (`SignedCms`) con cadena completa y marca de tiempo, invocando la ventana segura de PIN de Windows (`silent: false`).
