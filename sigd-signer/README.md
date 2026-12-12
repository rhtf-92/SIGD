# SIGD Signer v2.0.0-multi-dnie — IESTP Público «Suiza»

Agente local nativo para Windows 10 y 11 de firma digital PAdES con **DNI electrónico peruano (Multi-DNIe)** integrado con **SIGD-RENATO** (`https://sigd-renato.onrender.com`).

## Capacidades principales

- **Compatibilidad Multi-DNIe:** catálogo extensible de perfiles ATR y AIDs de solo lectura (`DNIe 1.0 IAS-ECC/Oberthur`, `DNIe 2.0 IDEMIA EID PE / Gemalto`, `DNIe 3.0 ChipDoc`). *(Nota: las pruebas automatizadas están aprobadas; las pruebas físicas con cada generación de tarjeta quedan pendientes de hardware).*
- **Detección dinámica e invalidación de caché al cambiar de tarjeta:** preflight PC/SC de solo lectura sin PIN que correlaciona huellas del chip insertado e invalida de inmediato certificados en caché de tarjetas anteriores sin reiniciar SIGD.
- **Parser estricto X.509:** valida longitud exacta ASN.1 DER (rechaza lecturas truncadas), preserva ceros iniciales en DNI (`00XXXXXX`), limpia sufijos técnicos y rechaza certificados CA, de autenticación, de cifrado o vencidos.
- **Seguridad del PIN:** el PIN se solicita únicamente mediante Windows, nunca pasa por la web ni por el backend, nunca se guarda en logs y nunca se reintenta automáticamente.
- **Firma incremental PAdES-B-B e insignia oficial del IESTP Público «Suiza»:** preserva múltiples firmas secuenciales en el mismo PDF e incrusta localmente la insignia institucional.

## Requisitos en Windows 10 / 11

1. Windows 10 o Windows 11 (64 bits) con el servicio **Tarjeta inteligente (`SCardSvr`)** en ejecución.
2. Lector USB CCID compatible (ej. **Bit4id miniLector EVO**) conectado.
3. Controladores/middleware oficiales del DNIe peruano (RENIEC / IDEMIA / Bit4id) instalados.
4. `.NET 10` instalado para ejecutar el instalador desde el código fuente.

## Instalación y actualización (sin desactivar protecciones de Windows)

1. Abra la carpeta `sigd-signer\installer\` del proyecto y ejecute con doble clic (o desde PowerShell):
   ```powershell
   .\Instalar-SigdSigner.cmd
   ```
   El script publica `sigd-signer.exe` en `%LOCALAPPDATA%\SIGD\SigdSigner`, copia `allowed-servers.json` con `https://sigd-renato.onrender.com` y registra `sigd-signer://` en `HKCU` (sin permisos de administrador).
2. **Para actualizar** a una nueva versión: vuelva a ejecutar `.\Instalar-SigdSigner.cmd` (sobrescribe el ejecutable en `%LOCALAPPDATA%\SIGD\SigdSigner` y conserva la configuración).
3. **Para desinstalar**: ejecute `.\Desinstalar-SigdSigner.cmd`.

## Diagnóstico y uso normal

- **Uso normal desde SIGD Web:** ingrese a SIGD en el navegador, abra un documento pendiente de firma y haga clic en **Firmar con DNIe**. Windows activará `SIGD Signer` automáticamente sin requerir consola ni `dotnet run`.
- **Diagnóstico técnico de lector y tarjeta (sin pedir PIN):**
  ```powershell
  "%LOCALAPPDATA%\SIGD\SigdSigner\sigd-signer.exe" detect-multi
  ```
- **Pruebas automatizadas (desarrollo):**
  ```powershell
  dotnet run --project tests\SigdSigner.Core.Tests\SigdSigner.Core.Tests.csproj
  ```

## Alcance honesto de validación

- El agente genera y verifica firmas **PAdES Baseline B-B** (`ETSI.CAdES.detached`) con contraste independiente en OpenSSL.
- La validación definitiva de confianza PKI/OCSP/CRL/TSA y la acreditación oficial IOFE permanecen pendientes y se informan de forma transparente.
