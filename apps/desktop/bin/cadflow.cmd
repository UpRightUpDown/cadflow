@echo off
rem The `cadflow` command line of an installed cadflow on Windows. The command "Put the cadflow
rem command line on your PATH" puts this folder on your PATH. It runs cadflow's own executable as
rem Node on the command line it carries, and `cadflow launch` starts that same cadflow.
setlocal
for %%I in ("%~dp0..\..\cadflow.exe") do set "CADFLOW_APP=%%~fI"
set ELECTRON_RUN_AS_NODE=1
"%CADFLOW_APP%" "%~dp0..\app.asar\out\main\cli.js" %*
exit /b %ERRORLEVEL%
