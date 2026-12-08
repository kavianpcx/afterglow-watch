Unicode true
!include "MUI2.nsh"

!ifndef CLIENT_DIR
  !error "Provide the packaged client directory"
!endif
!ifndef OUTFILE_PATH
  !error "Provide the setup executable output path"
!endif
Name "Afterglow Watch"
OutFile "${OUTFILE_PATH}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\Afterglow Watch"
SetCompressor zlib
VIProductVersion "0.2.0.0"
VIAddVersionKey "ProductName" "Afterglow Watch"
VIAddVersionKey "FileDescription" "Afterglow Watch Setup"
VIAddVersionKey "FileVersion" "0.2.0"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Kavian PCX"

!insertmacro MUI_PAGE_WELCOME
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
FunctionEnd

Section "Afterglow Watch"
  SetOutPath "$INSTDIR\client"
  File /r "${CLIENT_DIR}\*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Afterglow Watch"
  CreateShortCut "$SMPROGRAMS\Afterglow Watch\Afterglow Watch.lnk" "$INSTDIR\client\Afterglow.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayName" "Afterglow Watch"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayVersion" "0.2.0"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch" "DisplayIcon" "$INSTDIR\client\Afterglow.exe"
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Afterglow Watch"
  Delete "$SMPROGRAMS\Afterglow Watch\Afterglow Watch.lnk"
  RMDir "$SMPROGRAMS\Afterglow Watch"
  RMDir /r "$INSTDIR\client"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Afterglow Watch"
SectionEnd
