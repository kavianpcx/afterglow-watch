Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "FileFunc.nsh"
!include "nsDialogs.nsh"

!ifndef CLIENT_DIR
  !error "Provide the packaged client directory"
!endif
!ifndef OUTFILE_PATH
  !error "Provide the setup executable output path"
!endif
!define APP_REG "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch"
!define SHORTCUT_FILE "Lanowatch.lnk"
!define LEGACY_SHORTCUT_FILE "Afterglow Watch.lnk"

!macro RemoveManagedDesktopShortcut LINK KEY
  ClearErrors
  ReadRegDWORD $0 HKCU "${APP_REG}" "${KEY}"
  ${IfNot} ${Errors}
  ${AndIf} $0 == 1
  ${AndIf} $DESKTOP != ""
    ClearErrors
    Delete "$DESKTOP\${LINK}"
    ${IfNot} ${FileExists} "$DESKTOP\${LINK}"
      DeleteRegValue HKCU "${APP_REG}" "${KEY}"
    ${EndIf}
  ${EndIf}
!macroend

Var DesktopShortcutChoice
Var DesktopShortcutCheckbox

Name "Lanowatch"
OutFile "${OUTFILE_PATH}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Afterglow Watch"
SetCompressor zlib
VIProductVersion "0.2.1.0"
VIAddVersionKey "ProductName" "Lanowatch"
VIAddVersionKey "FileDescription" "Lanowatch Setup"
VIAddVersionKey "FileVersion" "0.2.1"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Kavian PCX"

!insertmacro MUI_PAGE_WELCOME
Page custom ShortcutPage ShortcutPageLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\client\Afterglow.exe"
!define MUI_FINISHPAGE_RUN_NOTCHECKED
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Afterglow Watch"
  # A first installation (including upgrades from v0.2.0) selects the shortcut.
  StrCpy $DesktopShortcutChoice ${BST_CHECKED}
  ClearErrors
  ReadRegDWORD $0 HKCU "${APP_REG}" "DesktopShortcutChoice"
  ${IfNot} ${Errors}
  ${AndIf} $0 == ${BST_UNCHECKED}
    StrCpy $DesktopShortcutChoice ${BST_UNCHECKED}
  ${EndIf}

  # In unattended setups, /S /NODESKTOP explicitly opts out.
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/NODESKTOP" $1
  ${IfNot} ${Errors}
    StrCpy $DesktopShortcutChoice ${BST_UNCHECKED}
  ${EndIf}
  ClearErrors
FunctionEnd

Function ShortcutPage
  !insertmacro MUI_HEADER_TEXT "Choose shortcuts" "Choose how to open Lanowatch."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 24u "Lanowatch always adds a shortcut to your Start menu."
  Pop $0
  ${NSD_CreateCheckbox} 0 36u 100% 13u "Create a desktop shortcut"
  Pop $DesktopShortcutCheckbox
  ${NSD_SetState} $DesktopShortcutCheckbox $DesktopShortcutChoice
  nsDialogs::Show
FunctionEnd

Function ShortcutPageLeave
  ${NSD_GetState} $DesktopShortcutCheckbox $DesktopShortcutChoice
FunctionEnd

Section "Lanowatch"
  SetOutPath "$INSTDIR\client"
  File /r "${CLIENT_DIR}\*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  # These shell variables follow the current user's redirected Known Folders.
  # CreateShortCut takes the working directory from $OUTDIR.
  SetOutPath "$INSTDIR\client"
  CreateDirectory "$SMPROGRAMS\Lanowatch"
  ClearErrors
  CreateShortCut "$SMPROGRAMS\Lanowatch\${SHORTCUT_FILE}" "$INSTDIR\client\Afterglow.exe"
  ${IfNot} ${Errors}
    Delete "$SMPROGRAMS\Afterglow Watch\${LEGACY_SHORTCUT_FILE}"
    RMDir "$SMPROGRAMS\Afterglow Watch"
  ${EndIf}
  ${If} $DesktopShortcutChoice == ${BST_CHECKED}
    ${If} $DESKTOP != ""
      ClearErrors
      CreateShortCut "$DESKTOP\${SHORTCUT_FILE}" "$INSTDIR\client\Afterglow.exe"
      ${If} ${Errors}
        DetailPrint "Couldn't create the desktop shortcut. Use the Lanowatch Start menu shortcut."
      ${Else}
        WriteRegDWORD HKCU "${APP_REG}" "LanowatchDesktopShortcutManaged" 1
        !insertmacro RemoveManagedDesktopShortcut "${LEGACY_SHORTCUT_FILE}" "DesktopShortcutManaged"
      ${EndIf}
    ${EndIf}
  ${Else}
    !insertmacro RemoveManagedDesktopShortcut "${SHORTCUT_FILE}" "LanowatchDesktopShortcutManaged"
    !insertmacro RemoveManagedDesktopShortcut "${LEGACY_SHORTCUT_FILE}" "DesktopShortcutManaged"
  ${EndIf}
  WriteRegDWORD HKCU "${APP_REG}" "DesktopShortcutChoice" $DesktopShortcutChoice
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayName" "Lanowatch"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayVersion" "0.2.1"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayIcon" "$INSTDIR\client\Afterglow.exe"
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Afterglow Watch"
  Delete "$SMPROGRAMS\Lanowatch\${SHORTCUT_FILE}"
  Delete "$SMPROGRAMS\Afterglow Watch\${LEGACY_SHORTCUT_FILE}"
  !insertmacro RemoveManagedDesktopShortcut "${SHORTCUT_FILE}" "LanowatchDesktopShortcutManaged"
  !insertmacro RemoveManagedDesktopShortcut "${LEGACY_SHORTCUT_FILE}" "DesktopShortcutManaged"
  RMDir "$SMPROGRAMS\Lanowatch"
  RMDir "$SMPROGRAMS\Afterglow Watch"
  RMDir /r "$INSTDIR\client"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch"
SectionEnd
