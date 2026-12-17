@echo off
rem Work24 NCS job counseling tool - start (keep this window open while using the tool)
rem Saved as ASCII + CRLF on purpose: cmd misreads UTF-8/LF batch files after "chcp 65001".
chcp 65001 >nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo [!] Not installed yet. Run setup.bat first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" app\server.py %*
pause
