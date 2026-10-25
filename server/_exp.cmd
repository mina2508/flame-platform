@echo off
cd /d "%~dp0"
node export-to-d1.mjs 1> _exp_out.txt 2>&1
echo ===EXIT %ERRORLEVEL%=== >> _exp_out.txt
