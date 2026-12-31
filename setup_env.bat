@echo off
setlocal
cd /d "%~dp0"

echo ============================================================
echo  2-DOF Camera Gimbal - setup Python environment
echo  Creates a private virtual environment in .venv and installs
echo  the requirements there. Your global Python is not changed.
echo ============================================================
echo.

python --version >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python 3 was not found in PATH.
  echo Install Python 3 from https://www.python.org/downloads/ and run again.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment .venv ...
  python -m venv .venv
  if errorlevel 1 (
    echo [ERROR] Failed to create the virtual environment.
    pause
    exit /b 1
  )
)

echo Installing dependencies into .venv ...
".venv\Scripts\python.exe" -m pip install --upgrade pip --disable-pip-version-check
".venv\Scripts\python.exe" -m pip install -r requirements.txt --disable-pip-version-check
if errorlevel 1 (
  echo [ERROR] Dependency installation failed.
  pause
  exit /b 1
)

echo.
echo Environment ready. Now run run_app.bat to start the control app.
pause
