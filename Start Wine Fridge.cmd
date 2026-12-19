@echo off
title Wine Fridge
cd /d "%~dp0"
echo Starting the Wine Fridge container...
docker compose up -d
if errorlevel 1 (
  echo.
  echo Could not start. Is Docker Desktop running? Open it and try again.
) else (
  echo.
  echo Wine Fridge is up:  http://localhost:8177
  start http://localhost:8177
)
pause
