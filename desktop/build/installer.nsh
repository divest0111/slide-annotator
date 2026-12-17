; Windows installer additions (electron-builder includes this file: see electron-builder.config.js).
; Keep this file ASCII-only; the app's names come from electron-builder's own defines.
;
; "Open with" for .pptx. electron-builder's fileAssociations would make the app the default program
; for .pptx, taking the file type from PowerPoint. The app only edits finished decks, so it is listed
; under "Open with" instead and the default stays as it is.
!define DECK_PROGID "${APP_ID}.pptx"

!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DECK_PROGID}" "" "${PRODUCT_NAME}"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DECK_PROGID}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHELL_CONTEXT "Software\Classes\${DECK_PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHELL_CONTEXT "Software\Classes\.pptx\OpenWithProgids" "${DECK_PROGID}" ""
  System::Call 'Shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHELL_CONTEXT "Software\Classes\.pptx\OpenWithProgids" "${DECK_PROGID}"
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.pptx\OpenWithProgids"
  DeleteRegKey /ifempty SHELL_CONTEXT "Software\Classes\.pptx"
  DeleteRegKey SHELL_CONTEXT "Software\Classes\${DECK_PROGID}"
  System::Call 'Shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
