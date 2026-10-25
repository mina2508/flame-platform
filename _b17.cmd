@echo off
set OUT=%~dp0_b17_out.txt
cd /d "%~dp0client"
call npm run build > "%OUT%" 2>&1
echo B17-DONE-MARK-9910 >> "%OUT%"
