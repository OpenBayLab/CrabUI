!include "FileFunc.nsh"

!macro preInit
  !ifndef BUILD_UNINSTALLER
    Var /GLOBAL crabuiRequestedDir
    StrCpy $crabuiRequestedDir "$INSTDIR"
  !endif
!macroend

!macro customInit
  ${If} ${Silent}
  ${AndIfNot} ${isUpdated}
  ${AndIf} $crabuiRequestedDir != ""
    ; StdUtils.GetParameter 在空格处截断 /D，保留 NSIS 已解析的完整目录。
    ${StdUtils.GetParameter} $R0 "D" ""
    ${If} $R0 != ""
      StrCpy $INSTDIR "$crabuiRequestedDir"
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !define MUI_PAGE_CUSTOMFUNCTION_PRE crabuiInstallDirectory
  Function crabuiInstallDirectory
    ${If} ${isUpdated}
      Return
    ${EndIf}
    ; GetFullPathName 在目录尚未创建时可能返回空字符串。
    StrCpy $0 "$INSTDIR" 1 -1
    ${DoWhile} $0 == "\"
      StrCpy $INSTDIR "$INSTDIR" -1
      StrCpy $0 "$INSTDIR" 1 -1
    ${Loop}
    ${GetFileName} "$INSTDIR" $0
    ${If} $0 != "${APP_FILENAME}"
      Call instFilesPre
      ${GetFileName} "$INSTDIR" $0
      ${If} $0 != "${APP_FILENAME}"
        StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend
