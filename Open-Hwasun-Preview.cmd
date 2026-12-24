@echo off
setlocal
pushd "%~dp0" || exit /b 1
if exist "D:\Codex-Hwasun-Workspace\tmp\" (
  set "TEMP=D:\Codex-Hwasun-Workspace\tmp"
  set "TMP=D:\Codex-Hwasun-Workspace\tmp"
  set "npm_config_cache=D:\Codex-Hwasun-Workspace\npm-cache"
  set "PLAYWRIGHT_BROWSERS_PATH=D:\Codex-Hwasun-Workspace\playwright-browsers"
)
set "HWASUN_PREVIEW_OPEN=1"
if not exist "node_modules\vite\bin\vite.js" (
  echo Dependencies are missing. See docs\collaboration\LOCAL-PREVIEW.md
  pause
  exit /b 1
)
call npm.cmd run dev:collab
if errorlevel 1 pause
popd
endlocal
