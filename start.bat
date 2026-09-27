@echo off
cd /d "%~dp0"
echo http://localhost:8000 에서 실행 중 (종료: Ctrl+C)
start "" http://localhost:8000
python -m http.server 8000
