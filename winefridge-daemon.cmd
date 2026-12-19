@echo off
rem RETIRED. Wine Fridge now runs in Docker (see docker-compose.yml).
rem This script intentionally does nothing — a second server on port 8177
rem hijacks traffic from the container (it happened once; never again).
echo Wine Fridge runs in Docker now. Use "Start Wine Fridge.cmd" or: docker compose up -d
exit /b 0
