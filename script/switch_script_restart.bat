@echo off
setlocal enabledelayedexpansion
rem ==========================================================================
rem switch_script_restart.bat
rem ==========================================================================
rem 【役割】
rem   PPx の Script Module を切り替えて PPx を再起動するための補助バッチ。
rem   設定メニューの「Wine / Windows 環境切替」から自動で呼ばれます。
rem   PPx 起動中は DLL がロックされてリネームできないため、PPx 終了後に
rem   DLL 名を書き換えてから PPCW.EXE を再起動する役割を担います。
rem
rem 【使い方】
rem   switch_script_restart.bat 引数1 [norestart]
rem     quickjs   : WSH を無効化・QuickJS を有効化して PPx を再起動
rem                 PPXSCR64.DLL -> PPXSCR64.DL_ / ppxqjs64.dl_ -> ppxqjs64.dll
rem     wsh       : QuickJS を無効化・WSH を有効化して PPx を再起動
rem                 ppxqjs64.dll -> ppxqjs64.dl_ / PPXSCR64.DL_ -> PPXSCR64.DLL
rem     restart   : DLL は変更せず、PPx の再起動のみ行う
rem     norestart : 第2引数に指定すると DLL 切替のみ行い再起動しない
rem
rem 【仕様】
rem   ・ポータブル対応: このバッチの親フォルダを PPx 本体フォルダとして自動取得
rem   ・安全ガード付き: 切替先の DLL が見つからない場合は既存 DLL を無効化しない
rem   ・Windows / Wine 共通で動作
rem ==========================================================================

set "TARGET=%~1"
set "OPT=%~2"
for %%I in ("%~dp0..") do set "PPXDIR=%%~fI"
if "%PPXDIR:~-1%"=="\" set "PPXDIR=%PPXDIR:~0,-1%"

if "%TARGET%"=="" exit /b 1

rem Give *closeppx a moment to close all PPx processes cleanly
if /i not "%OPT%"=="norestart" (
  ping -n 2 127.0.0.1 >nul 2>&1
)

if /i "%TARGET%"=="restart" goto RESTART_PPX
if /i "%TARGET%"=="quickjs" goto DO_QUICKJS
if /i "%TARGET%"=="wsh" goto DO_WSH
exit /b 1

:DO_QUICKJS
rem Safety guard: do not disable WSH if QuickJS DLL is missing
if not exist "%PPXDIR%\ppxqjs64.dll" if not exist "%PPXDIR%\ppxqjs64.dl_" goto RESTART_PPX
set "RETRY=0"
:WAIT_WSH_UNLOCK
if exist "%PPXDIR%\PPXSCR64.DLL" (
  ren "%PPXDIR%\PPXSCR64.DLL" "PPXSCR64.DL_" >nul 2>&1
)
if exist "%PPXDIR%\PPXSCR64.DLL" (
  set /a RETRY+=1
  if !RETRY! LSS 30 (
    ping -n 2 127.0.0.1 >nul 2>&1
    goto WAIT_WSH_UNLOCK
  )
  exit /b 2
)
if exist "%PPXDIR%\ppxqjs64.dl_" (
  if not exist "%PPXDIR%\ppxqjs64.dll" (
    ren "%PPXDIR%\ppxqjs64.dl_" "ppxqjs64.dll" >nul 2>&1
  )
)
goto RESTART_PPX

:DO_WSH
rem Safety guard: do not disable QuickJS if WSH DLL is missing
if not exist "%PPXDIR%\PPXSCR64.DLL" if not exist "%PPXDIR%\PPXSCR64.DL_" goto RESTART_PPX
set "RETRY=0"
:WAIT_QJS_UNLOCK
if exist "%PPXDIR%\ppxqjs64.dll" (
  ren "%PPXDIR%\ppxqjs64.dll" "ppxqjs64.dl_" >nul 2>&1
)
if exist "%PPXDIR%\ppxqjs64.dll" (
  set /a RETRY+=1
  if !RETRY! LSS 30 (
    ping -n 2 127.0.0.1 >nul 2>&1
    goto WAIT_QJS_UNLOCK
  )
  exit /b 2
)
if exist "%PPXDIR%\PPXSCR64.DL_" (
  if not exist "%PPXDIR%\PPXSCR64.DLL" (
    ren "%PPXDIR%\PPXSCR64.DL_" "PPXSCR64.DLL" >nul 2>&1
  )
)
goto RESTART_PPX

:RESTART_PPX
if /i "%OPT%"=="norestart" exit /b 0
if exist "%PPXDIR%\PPCW.EXE" (
  start "" "%PPXDIR%\PPCW.EXE"
)
exit /b 0
