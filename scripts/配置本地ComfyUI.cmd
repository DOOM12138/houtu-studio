@echo off
"%~dp0..\runtime\node.exe" "%~dp0install-comfy-runtime.mjs" --root "%~dp0.." --online
if errorlevel 1 echo ComfyUI setup did not complete. Open Houtu settings to inspect and continue.
pause
