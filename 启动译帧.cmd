@echo off
setlocal
title FrameLingo
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
    if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" -c "import fastapi,uvicorn,httpx,dotenv,imageio_ffmpeg" >nul 2>&1
if errorlevel 1 (
    ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
    if errorlevel 1 goto fail
)
if not exist "dist\index.html" (
    call npm.cmd ci --no-audit --no-fund
    if errorlevel 1 goto fail
    call npm.cmd run build
    if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" launch.py %*
if not errorlevel 1 exit /b 0
:fail
echo Failed to start FrameLingo. Check Python, Node.js and port 8765.
pause
exit /b 1
