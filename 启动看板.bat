@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0云上观测站"

set "NODE_EXE="
for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%N"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE_EXE (
  echo.
  echo 没有找到 Node.js。请先安装 Node.js 18 或更高版本，再重新双击本文件。
  echo 下载地址：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

echo 正在准备看板...
"%NODE_EXE%" scripts\build.js
if errorlevel 1 (
  echo.
  echo 页面准备失败，请把上面的提示发给技术支持看看。
  echo.
  pause
  exit /b 1
)

set "OPEN_ARG=--open"
if /i "%~1"=="--no-open" set "OPEN_ARG="
"%NODE_EXE%" server.js %OPEN_ARG%
if errorlevel 1 (
  echo.
  echo 看板没有正常启动，请把上面的提示发给技术支持看看。
  echo.
  pause
  exit /b 1
)
