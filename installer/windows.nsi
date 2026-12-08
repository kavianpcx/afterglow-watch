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
!define SHORTCUT_FILE "Afterglow Watch.lnk"

Var DesktopShortcutChoice
Var DesktopShortcutCheckbox

Name "Afterglow Watch"
OutFile "${OUTFILE_PATH}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Afterglow Watch"
SetCompressor zlib
VIProductVersion "0.2.1.0"
VIAddVersionKey "ProductName" "Afterglow Watch"
VIAddVersionKey "FileDescription" "Afterglow Watch Setup"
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
  !insertmacro MUI_HEADER_TEXT "Choose shortcuts" "Choose how to open Afterglow Watch."
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 24u "Afterglow Watch always adds a shortcut to your Start menu."
  Pop $0
  ${NSD_CreateCheckbox} 0 36u 100% 13u "Create a desktop shortcut"
  Pop $DesktopShortcutCheckbox
  ${NSD_SetState} $DesktopShortcutCheckbox $DesktopShortcutChoice
  nsDialogs::Show
FunctionEnd

Function ShortcutPageLeave
  ${NSD_GetState} $DesktopShortcutCheckbox $DesktopShortcutChoice
FunctionEnd

Section "Afterglow Watch"
  SetOutPath "$INSTDIR\client"
  File /r "${CLIENT_DIR}\*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  # These shell variables follow the current user's redirected Known Folders.
  # CreateShortCut takes the working directory from $OUTDIR.
  SetOutPath "$INSTDIR\client"
  CreateDirectory "$SMPROGRAMS\Afterglow Watch"
  CreateShortCut "$SMPROGRAMS\Afterglow Watch\${SHORTCUT_FILE}" "$INSTDIR\client\Afterglow.exe"
  ${If} $DesktopShortcutChoice == ${BST_CHECKED}
    ${If} $DESKTOP != ""
      ClearErrors
      CreateShortCut "$DESKTOP\${SHORTCUT_FILE}" "$INSTDIR\client\Afterglow.exe"
      ${If} ${Errors}
        DetailPrint "Couldn't create the desktop shortcut. Use the Afterglow Watch Start menu shortcut."
      ${Else}
        WriteRegDWORD HKCU "${APP_REG}" "DesktopShortcutManaged" 1
      ${EndIf}
    ${EndIf}
  ${Else}
    ClearErrors
    ReadRegDWORD $0 HKCU "${APP_REG}" "DesktopShortcutManaged"
    ${IfNot} ${Errors}
    ${AndIf} $0 == 1
    ${AndIf} $DESKTOP != ""
      ClearErrors
      Delete "$DESKTOP\${SHORTCUT_FILE}"
      ${IfNot} ${FileExists} "$DESKTOP\${SHORTCUT_FILE}"
        DeleteRegValue HKCU "${APP_REG}" "DesktopShortcutManaged"
      ${EndIf}
    ${EndIf}
  ${EndIf}
  WriteRegDWORD HKCU "${APP_REG}" "DesktopShortcutChoice" $DesktopShortcutChoice
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayName" "Afterglow Watch"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayVersion" "0.2.1"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayIcon" "$INSTDIR\client\Afterglow.exe"
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Afterglow Watch"
  Delete "$SMPROGRAMS\Afterglow Watch\${SHORTCUT_FILE}"
  ClearErrors
  ReadRegDWORD $0 HKCU "${APP_REG}" "DesktopShortcutManaged"
  ${IfNot} ${Errors}
  ${AndIf} $0 == 1
  ${AndIf} $DESKTOP != ""
    Delete "$DESKTOP\${SHORTCUT_FILE}"
  ${EndIf}
  RMDir "$SMPROGRAMS\Afterglow Watch"
  RMDir /r "$INSTDIR\client"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch"
SectionEnd
