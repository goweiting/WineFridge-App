@echo off
title Wine Fridge
cd /d "%~dp0"
echo Stopping the Wine Fridge container...
docker compose down
echo Done.
pause
