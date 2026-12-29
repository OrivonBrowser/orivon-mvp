; Registers Orivon with Windows as a web browser, so it is listed under "Default apps" and the person can
; choose it for http and https. Windows keeps that choice per user and does not let a program set it:
; the app opens Settings (src/main/os/default-browser-runner.ts) and the person picks.
; It also registers the `orivon` link scheme (`orivon:open?u=...`), which no other program claims, so it is
; Orivon's from the install and is not a choice the person makes under "Default apps".
;
; The browser updates itself by running a newer installer silently (src/main/self-update/install/). For a start of the
; browser that arrived meanwhile, or a restart it was asked for, it leaves the file ORIVON_OPEN_AFTER names, holding in
; UTF-16 the arguments to start with; Orivon is then started from here with them. --force-run already starts it with
; none, so it is started from here then only when there are some.
;
; The names below are what a pinned shortcut and a default-app choice key on: renaming one costs the person
; their choice, so they are fixed. The `--` in the URL command ends the switches, so a link can
; never be read as one.

!define ORIVON_CLIENT_KEY "Software\Clients\StartMenuInternet\Orivon"
!define ORIVON_URL_CLASS "Software\Classes\OrivonURL"
!define ORIVON_DOC_CLASS "Software\Classes\OrivonHTML"
!define ORIVON_LINK_CLASS "Software\Classes\orivon"

; Orivon opens .html, .htm, .xhtml, .svg and .pdf files. They are listed under Capabilities and under each
; extension's OpenWithProgids, which puts Orivon in "Open with" and in Settings > Default apps; the install never
; takes an extension over, so the person's choice stays theirs. Provisional until measured on Windows.
!macro orivonDocExtension EXT
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\Capabilities\FileAssociations" "${EXT}" "OrivonHTML"
  WriteRegStr SHCTX "Software\Classes\${EXT}\OpenWithProgids" "OrivonHTML" ""
!macroend

!macro orivonDocExtensionRemove EXT
  DeleteRegValue SHCTX "Software\Classes\${EXT}\OpenWithProgids" "OrivonHTML"
!macroend

; The name of the file this installer was started from, written as it is: a package tagged for an app is a copy of
; the same installer under another name, and the browser reads the tag from this file the first time it runs. Nothing
; is parsed here (src/main/flavour/flavours.ts does that, against an allowlist).
!define ORIVON_INSTALLER_NAME "installer-name.txt"

!macro customInstall
  FileOpen $0 "$INSTDIR\${ORIVON_INSTALLER_NAME}" w
  FileWrite $0 "$EXEFILE"
  FileClose $0
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}" "" "Orivon"
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\Capabilities" "ApplicationName" "Orivon"
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\Capabilities" "ApplicationDescription" "A browser that runs applications Chrome cannot"
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\Capabilities" "ApplicationIcon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\Capabilities\URLAssociations" "http" "OrivonURL"
  WriteRegStr SHCTX "${ORIVON_CLIENT_KEY}\Capabilities\URLAssociations" "https" "OrivonURL"
  WriteRegStr SHCTX "Software\RegisteredApplications" "Orivon" "${ORIVON_CLIENT_KEY}\Capabilities"
  WriteRegStr SHCTX "${ORIVON_URL_CLASS}" "" "Orivon URL"
  WriteRegStr SHCTX "${ORIVON_URL_CLASS}" "URL Protocol" ""
  WriteRegStr SHCTX "${ORIVON_URL_CLASS}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "${ORIVON_URL_CLASS}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
  WriteRegStr SHCTX "${ORIVON_LINK_CLASS}" "" "URL:Orivon link"
  WriteRegStr SHCTX "${ORIVON_LINK_CLASS}" "URL Protocol" ""
  WriteRegStr SHCTX "${ORIVON_LINK_CLASS}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "${ORIVON_LINK_CLASS}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
  WriteRegStr SHCTX "${ORIVON_DOC_CLASS}" "" "Orivon document"
  WriteRegStr SHCTX "${ORIVON_DOC_CLASS}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "${ORIVON_DOC_CLASS}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" -- "%1"'
  !insertmacro orivonDocExtension ".html"
  !insertmacro orivonDocExtension ".htm"
  !insertmacro orivonDocExtension ".xhtml"
  !insertmacro orivonDocExtension ".svg"
  !insertmacro orivonDocExtension ".pdf"
  ; The browser set this so an interrupted update is run again at the next sign-in.
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\RunOnce" "OrivonUpdate"
  ReadEnvStr $1 "ORIVON_OPEN_AFTER"
  ${If} $1 != ""
  ${AndIf} ${FileExists} "$1"
    StrCpy $2 ""
    ClearErrors
    FileOpen $3 "$1" r
    FileReadUTF16LE $3 $2
    FileClose $3
    Delete "$1"
    ${If} $2 != ""
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" $2'
    ${ElseIfNot} ${isForceRun}
      Exec '"$INSTDIR\${APP_EXECUTABLE_FILENAME}"'
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  Delete "$INSTDIR\${ORIVON_INSTALLER_NAME}"
  !insertmacro orivonDocExtensionRemove ".html"
  !insertmacro orivonDocExtensionRemove ".htm"
  !insertmacro orivonDocExtensionRemove ".xhtml"
  !insertmacro orivonDocExtensionRemove ".svg"
  !insertmacro orivonDocExtensionRemove ".pdf"
  DeleteRegKey SHCTX "${ORIVON_DOC_CLASS}"
  DeleteRegKey SHCTX "${ORIVON_CLIENT_KEY}"
  DeleteRegValue SHCTX "Software\RegisteredApplications" "Orivon"
  DeleteRegKey SHCTX "${ORIVON_URL_CLASS}"
  DeleteRegKey SHCTX "${ORIVON_LINK_CLASS}"
!macroend
