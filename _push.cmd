@echo off
set GIT="%LOCALAPPDATA%\Programs\Git\cmd\git.exe"
cd /d "%~dp0"
%GIT% -c gc.auto=0 add -A
%GIT% -c gc.auto=0 commit -m "Slice 5b/5f: PWA + offline forms (Morning Assembly, Classroom Visitation) and Timetables (CSV upload, ministry validation, visitation prefill)"
%GIT% -c gc.auto=0 push origin main
