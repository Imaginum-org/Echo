; Echo's installer and uninstaller: before replacing or removing files, ask a running Echo to quit, so it
; stops its worker and closes its database cleanly. Only if it's still running after 30 seconds is it ended.
; Replaces electron-builder's default check, which ends the app's processes after about a second.

!macro customCheckAppRunning
  !define /redef ECHO_Q ${__COUNTER__}
  IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 echo_done_${ECHO_Q}
    DetailPrint "Asking Echo to stop its services and quit..."
    nsExec::Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --quit'
    Pop $0
    StrCpy $R1 0
    echo_wait_${ECHO_Q}:
      nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
      Pop $0
      StrCmp $0 0 0 echo_done_${ECHO_Q}
      IntOp $R1 $R1 + 1
      IntCmp $R1 30 echo_kill_${ECHO_Q} 0 echo_kill_${ECHO_Q}
      Sleep 1000
      Goto echo_wait_${ECHO_Q}
    echo_kill_${ECHO_Q}:
      DetailPrint "Echo didn't quit in time; ending it."
      nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
      Pop $0
      Sleep 1500
  echo_done_${ECHO_Q}:
!macroend
