; Onyx aparece en «Abrir con» para los .md sin hacerse su programa
; predeterminado: solo se añade a OpenWithProgids (la asociación de Tauri
; escribe el valor por defecto de `.md` y se quedaría con todos los .md).

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Onyx.Markdown" "" "Markdown"
  WriteRegStr SHCTX "Software\Classes\Onyx.Markdown\DefaultIcon" "" "$INSTDIR\${MAINBINARYNAME}.exe,0"
  WriteRegStr SHCTX "Software\Classes\Onyx.Markdown\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "Onyx.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\.markdown\OpenWithProgids" "Onyx.Markdown" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".md" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes" ".markdown" ""
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0x1000, i 0, i 0)"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "Onyx.Markdown"
  DeleteRegValue SHCTX "Software\Classes\.markdown\OpenWithProgids" "Onyx.Markdown"
  DeleteRegKey SHCTX "Software\Classes\Onyx.Markdown"
  DeleteRegKey SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe\SupportedTypes"
  System::Call "shell32::SHChangeNotify(i 0x08000000, i 0x1000, i 0, i 0)"
!macroend
