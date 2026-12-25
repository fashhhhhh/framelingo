@echo off
setlocal
cd /d "%~dp0"
".venv\Scripts\python.exe" -m tools.prepare_review
pause
