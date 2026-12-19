@echo off
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\WineFridge.vbs" 2>nul
echo Old host-mode startup entry removed (if it existed).
echo To stop the container coming back at sign-in: untick "Start Docker Desktop
echo when you sign in" in Docker Desktop settings, or run "Stop Wine Fridge.cmd".
pause
