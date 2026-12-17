@echo off
rem Work24 NCS job counseling tool - first-time setup (run once)
rem Saved as ASCII + CRLF on purpose: cmd misreads UTF-8/LF batch files after "chcp 65001".
chcp 65001 >nul
cd /d "%~dp0"
echo [setup] Work24 NCS job counseling tool - run this once.

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY (
  where python >nul 2>nul && set "PY=python"
)
if not defined PY (
  echo [!] Python 3.11+ not found. Install it from https://www.python.org/downloads/ and tick "Add python.exe to PATH".
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo [1/3] Creating virtual environment ^(.venv^)
  %PY% -m venv .venv || (echo [!] Could not create the virtual environment. & pause & exit /b 1)
)

echo [2/3] Installing packages ^(torch etc. - takes a few minutes the first time^)
".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt || (echo [!] Package install failed. See the error above. & pause & exit /b 1)

echo [3/3] Preparing the embedding model ^(download from Hugging Face, about 300MB^) and the NCS index
".venv\Scripts\python.exe" app\prepare.py || (echo [!] Preparation failed. See the message above, then run setup.bat again. & pause & exit /b 1)

echo.
echo Setup complete. Double-click run.bat to start.
pause
