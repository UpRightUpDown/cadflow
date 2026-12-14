; electron-builder includes this in the Windows installer and uninstaller. It puts the `cadflow`
; command line (resources\bin) on the person's PATH, and takes it off on uninstall. An update runs
; the old uninstaller first, and keeps the entry. cadflow-path.ps1 does the edit; see why there.

!macro cadflowPath action
  InitPluginsDir
  File "/oname=$PLUGINSDIR\cadflow-path.ps1" "${BUILD_RESOURCES_DIR}\cadflow-path.ps1"
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\cadflow-path.ps1" ${action} "$INSTDIR\resources\bin"'
  Pop $0
  ; A machine whose policy blocks PowerShell scripts keeps its PATH; the app works, without `cadflow`
  ; on it. A one-click installer shows no details, so a message box says it. /SD IDOK skips the box
  ; in a silent run, which every update is (updates.ts), so an update never stops on it. An entry
  ; the uninstaller cannot remove names a deleted folder, which does no harm, so it says nothing.
  !if ${action} == add
    ${if} $0 != 0
      MessageBox MB_OK|MB_ICONEXCLAMATION "cadflow is installed, but it could not put its command line on your PATH, so a terminal will not find cadflow.$\r$\n$\r$\nTo add it yourself, open $\"Edit environment variables for your account$\" from the Start menu and add this folder to your Path:$\r$\n$\r$\n$INSTDIR\resources\bin" /SD IDOK
    ${endIf}
  !endif
  ; Open programs, such as Explorer, read the new PATH for the next program they start.
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=5000
!macroend

!macro customInstall
  !insertmacro cadflowPath add
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro cadflowPath remove
  ${endIf}
!macroend
