@echo off
title Wine Fridge
cd /d "%~dp0"
docker compose up -d
echo Wine Fridge container is up (it always runs in the background).
echo Open http://localhost:8177
pause
