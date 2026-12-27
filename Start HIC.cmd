@echo off
title HIC Maintenance
cd /d "%~dp0"
set "PATH=%PATH%;%ProgramFiles%\nodejs"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org and try again.
  pause
  exit /b 1
)
node scripts\open.mjs
if errorlevel 1 (
  echo.
  echo The app could not start. The message above says why.
  pause
)
