@echo off
setlocal
cd /d "%~dp0"
title FrameLingo - local speech recognition
echo Installs local CPU recognition in .venv and checks about 240 MB of models.
echo Sources: PyPI, Hugging Face (csukuangfj), GitHub (k2-fsa).
if not exist ".venv\Scripts\python.exe" (
    python -m venv .venv
    if errorlevel 1 goto fail
)
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements-asr.txt
if errorlevel 1 goto fail
".venv\Scripts\python.exe" -m server.asr_weights
if errorlevel 1 goto fail
echo Ready. Reopen the import panel in FrameLingo.
pause
exit /b 0
:fail
echo Installation failed. Check network and disk space. SRT import is still available.
pause
exit /b 1
