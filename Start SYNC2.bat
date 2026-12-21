@echo off
title SYNC 2 MyFord Touch Simulator
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Install Node 18+ from https://nodejs.org/ then run this again.
  pause
  exit /b 1
)
if not exist node_modules (
  echo First run: installing dependencies, this takes a minute...
  call npm install
  if errorlevel 1 ( echo npm install failed. & pause & exit /b 1 )
)
call npm run setup
call npm start
