@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ============================================================
echo   SIGD - Agente Local de Firma Digital con DNIe (RENIEC)
echo ============================================================
echo.

if not exist "bin\Release\net10.0-windows\SigdDnieAgent.exe" (
  echo [1/2] Compilando agente local DNIe...
  dotnet build -c Release
  if errorlevel 1 (
    echo [ERROR] No se pudo compilar SigdDnieAgent. Verifica .NET SDK e Internet/NuGet.
    pause
    exit /b 1
  )
)

echo [2/2] Iniciando servidor puente v1.1.0 en http://127.0.0.1:47890 ...
echo       Deja esta ventana abierta mientras firmas en el navegador.
echo       (Protegido contra bloqueo al hacer clic e instancias duplicadas)
echo.
"bin\Release\net10.0-windows\SigdDnieAgent.exe"
endlocal
