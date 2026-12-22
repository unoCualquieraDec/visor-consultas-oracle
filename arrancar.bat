@echo off
rem ============================================
rem  Arranca el visor de consultas Oracle
rem  Doble clic en este archivo y listo.
rem ============================================
cd /d "%~dp0"

rem Abre el programa en su propia ventana
start "Visor de consultas" cmd /k node servidor.js

rem Espera 2 segundos a que el programa este listo
timeout /t 2 /nobreak >nul

rem Abre la web en el navegador
start "" http://localhost:4000

rem Cierra esta ventana de arranque
exit
