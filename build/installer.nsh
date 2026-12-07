; electron-builder includes this in the Windows installer and uninstaller. It puts the `cadflow`
; command line (resources\bin) on the person's PATH, and takes it off on uninstall. An update runs the
; old uninstaller first, and keeps the entry. cadflow-path.ps1 does the edit; see why there.

!macro cadflowPath action
  InitPluginsDir
  File "/oname=$PLUGINSDIR\cadflow-path.ps1" "${BUILD_RESOURCES_DIR}\cadflow-path.ps1"
  nsExec::ExecToLog 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\cadflow-path.ps1" ${action} "$INSTDIR\resources\bin"'
  Pop $0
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
