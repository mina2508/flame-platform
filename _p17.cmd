@echo off
set OUT=%~dp0_p17_out.txt
set GIT="%LOCALAPPDATA%\Programs\Git\cmd\git.exe"
cd /d "%~dp0"
%GIT% -c gc.auto=0 add client/src/lib/i18n.jsx client/src/main.jsx client/src/components/Navbar.jsx client/src/pages/public/News.jsx client/src/pages/public/Activities.jsx > "%OUT%" 2>&1
%GIT% -c gc.auto=0 commit -m "feat(i18n): Slice 5a - English/French i18n foundation (context + EN/FR dictionary + navbar language toggle, remembered), applied to nav and News/Activities" >> "%OUT%" 2>&1
%GIT% -c gc.auto=0 push origin main >> "%OUT%" 2>&1
echo P17-DONE-MARK-4410 >> "%OUT%"
