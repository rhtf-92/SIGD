@echo off
title SIGD - Puente Local USB DNIe (Puerto 4789)
cd /d "%~dp0"
echo ==============================================================
echo  SIGD IESTP "Suiza" - Puente Local USB DNIe (127.0.0.1:4789)
echo  Deja esta ventana abierta mientras firmas con tu lectora USB.
echo ==============================================================
echo.
call npm --prefix backend run dnie:bridge
pause
