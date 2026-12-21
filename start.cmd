@echo off
setlocal
cd /d "%~dp0"
set PYTHONUTF8=1
if not exist backend\.env (
  python bridge.py setup
  if errorlevel 1 goto end
)
python bridge.py doctor
python bridge.py serve
:end
pause
