@echo off
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
if errorlevel 1 (
  echo Nightgrass did not install.
  exit /b 1
)
echo Nightgrass is installed outside Ludvig.
