@echo off
REM One-click deploy of the FLAME API Worker. Uses YOUR Cloudflare login (run "npx wrangler login" once if asked).
cd /d "%~dp0flame-cloudflare\api"
findstr /C:"replace with the real schedule" wrangler.toml >nul && (
  echo STOP: open flame-cloudflare\api\wrangler.toml and put the real cron schedule and variables from the Cloudflare dashboard first.
  pause
  exit /b 1
)
call npm install
echo.
echo Logged in as:
call npx wrangler whoami
echo.
echo Deploying flame-api ...
call npx wrangler deploy --keep-vars
echo.
echo Done. Tell Claude so it can test the live API.
pause
