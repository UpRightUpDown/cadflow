; electron-builder includes this in the Windows installer and uninstaller. Installing puts the
; `cadflow` command line on the account's PATH, and uninstalling takes it off.

!macro changePath CHANGE
  ; The app's own executable, run as Node. The variable goes again at once, or the cadflow the
  ; installer starts when it ends would run as Node too.
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", t "1")'
  nsExec::Exec /TIMEOUT=30000 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "$INSTDIR\resources\app.asar\out\main\installer-path.js" ${CHANGE} "$INSTDIR\resources\bin"'
  ; What it exited with. cadflow works without its command line, so a failure does not stop the installer.
  Pop $R0
  System::Call 'Kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", i 0)'
  ; Tells running programs, so a terminal that File Explorer opens has the new PATH without signing out.
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=1000
!macroend

!macro customInstall
  !insertmacro changePath add
!macroend

; An update runs the old version's uninstaller first, which leaves PATH to the installer.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro changePath remove
  ${endIf}
!macroend
