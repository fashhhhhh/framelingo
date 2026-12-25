@echo off
setlocal
cd /d "%~dp0"
if not exist ".env" (
  copy /-Y ".env.example" ".env" >nul
  if errorlevel 1 exit /b 1
)
notepad.exe "%CD%\.env"
