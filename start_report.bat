@echo off
rem Double-click to start the survey report tool (Streamlit) in your browser.
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo First run: creating Python environment, please wait...
  python -m venv .venv || goto :fail
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto :fail
)
echo Starting... a browser window will open. Close this window to stop.
".venv\Scripts\python.exe" -m streamlit run desktop\app.py
if errorlevel 1 goto :fail
goto :eof
:fail
echo.
echo Failed. Make sure Python 3.10+ is installed and in PATH, then try again.
pause
