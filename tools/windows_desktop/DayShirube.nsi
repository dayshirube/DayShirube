Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinVer.nsh"

!define APP_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"
!define EDGE_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define APP_MUTEX "Local\DayShirube.Desktop"
Name "DayShirube"
OutFile "${SETUP_EXE}"
InstallDir "$LOCALAPPDATA\Programs\${APP_ID}"
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID lzma
Icon "${PAYLOAD}\app\brand\bridge.ico"
UninstallIcon "${PAYLOAD}\app\brand\bridge.ico"
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "DayShirube"
VIAddVersionKey "CompanyName" "Silentium Works"
VIAddVersionKey "FileDescription" "DayShirube Setup"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 Silentium Works"
ShowInstDetails show
ShowUninstDetails show

Var UseLock
!define MUI_ABORTWARNING
!define MUI_COMPONENTSPAGE_NODESC
!define MUI_FINISHPAGE_RUN "$INSTDIR\app\DayShirube.exe"
!define MUI_FINISHPAGE_RUN_TEXT "$(LaunchApp)"
!define MUI_LANGDLL_ALLLANGUAGES
!define MUI_LANGDLL_ALWAYSSHOW
!define MUI_LANGDLL_REGISTRY_ROOT HKCU
!define MUI_LANGDLL_REGISTRY_KEY "${APP_KEY}"
!define MUI_LANGDLL_REGISTRY_VALUENAME "InstallerLanguage"
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Japanese"

LangString CoreName ${LANG_ENGLISH} "DayShirube application"
LangString CoreName ${LANG_JAPANESE} "DayShirube 本体"
LangString DesktopName ${LANG_ENGLISH} "Create a desktop shortcut"
LangString DesktopName ${LANG_JAPANESE} "デスクトップにショートカットを作る"
LangString LaunchApp ${LANG_ENGLISH} "Open DayShirube"
LangString LaunchApp ${LANG_JAPANESE} "DayShirube を開く"
LangString WrongSystem ${LANG_ENGLISH} "This installer requires Windows 11 on an x64 PC."
LangString WrongSystem ${LANG_JAPANESE} "このインストーラーは Windows 11 x64 用です。"
LangString Busy ${LANG_ENGLISH} "Choose Exit from the DayShirube menu or notification area, or close the other setup window. Then try again."
LangString Busy ${LANG_JAPANESE} "DayShirube のメニューか通知領域から「終了」を選ぶか、別のセットアップを閉じてから、もう一度実行してください。"
LangString RuntimeFailed ${LANG_ENGLISH} "Microsoft Edge WebView2 could not be installed. Check your connection and run Setup again."
LangString RuntimeFailed ${LANG_JAPANESE} "Microsoft Edge WebView2 を導入できませんでした。ネット接続を確認してセットアップをやり直してください。"
LangString InstallFailed ${LANG_ENGLISH} "Setup could not replace the application files. Choose Exit from the DayShirube menu or notification area, then run Setup again. Your workspace is separate."
LangString InstallFailed ${LANG_JAPANESE} "本体を入れ替えられませんでした。DayShirube のメニューか通知領域から「終了」を選び、セットアップをやり直してください。ワークスペースは別の場所にあります。"

!macro AcquireUseLock
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "${APP_MUTEX}") p .r0 ?e'
  Pop $1
  ${If} $0 == 0
  ${OrIf} $1 == 183
    MessageBox MB_OK|MB_ICONEXCLAMATION "$(Busy)" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  StrCpy $UseLock $0
!macroend

Function .onInit
  SetShellVarContext current
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP_ID}"
  ${IfNot} ${Silent}
    !insertmacro MUI_LANGDLL_DISPLAY
  ${EndIf}
  !insertmacro AcquireUseLock
  SetRegView 64
  ReadRegStr $0 HKLM "Software\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
  System::Call 'kernel32::IsWow64Process2(p -1, *i 0, *i .r1)'
  ${If} $0 < 22000
  ${OrIf} $1 != 34404
    MessageBox MB_OK|MB_ICONSTOP "$(WrongSystem)" /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
  SetRegView 32
FunctionEnd

Function un.onInit
  SetShellVarContext current
  !insertmacro MUI_UNGETLANGUAGE
  !insertmacro AcquireUseLock
  ; This installer never accepts a custom target directory.
  ${If} $INSTDIR != "$LOCALAPPDATA\Programs\${APP_ID}"
    Abort
  ${EndIf}
FunctionEnd

Function WebViewVersion
  SetRegView 32
  ReadRegStr $0 HKLM "${EDGE_KEY}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${EDGE_KEY}" "pv"
  ${EndIf}
FunctionEnd

; A scanner can still have a handle to a freshly extracted file.
; Retry only the directory rename and keep the existing rollback path.
!macro SwapDirectory Source Target
  StrCpy $R9 20
  ${Do}
    ClearErrors
    Rename "$INSTDIR\${Source}" "$INSTDIR\${Target}"
    ${IfNot} ${Errors}
      ${ExitDo}
    ${EndIf}
    IntOp $R9 $R9 - 1
    ${If} $R9 == 0
      SetErrors
      ${ExitDo}
    ${EndIf}
    Sleep 250
  ${Loop}
!macroend

Section "$(CoreName)"
  SectionIn RO
  Call WebViewVersion
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    InitPluginsDir
    File /oname=$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe "${BOOTSTRAPPER}"
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $1
    Call WebViewVersion
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      MessageBox MB_OK|MB_ICONSTOP "$(RuntimeFailed)" /SD IDOK
      SetErrorLevel 4
      Quit
    ${EndIf}
  ${EndIf}

  ; Restore an interrupted swap, then stage the complete body before touching it.
  SetOutPath "$INSTDIR"
  ${IfNot} ${FileExists} "$INSTDIR\app\DayShirube.exe"
  ${AndIf} ${FileExists} "$INSTDIR\previous\DayShirube.exe"
    ClearErrors
    !insertmacro SwapDirectory previous app
    IfErrors failed
  ${EndIf}
  RMDir /r "$INSTDIR\incoming"
  SetOutPath "$INSTDIR\incoming"
  ClearErrors
  File /r "${PAYLOAD}\*"
  IfErrors failed
  SetOutPath "$INSTDIR"
  ClearErrors
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  IfErrors failed
  ${If} ${FileExists} "$INSTDIR\app\DayShirube.exe"
    RMDir /r "$INSTDIR\previous"
    ClearErrors
    !insertmacro SwapDirectory app previous
    IfErrors failed
  ${EndIf}
  ClearErrors
  !insertmacro SwapDirectory incoming app
  IfErrors restore

  CreateShortCut "$SMPROGRAMS\${APP_LABEL}.lnk" "$INSTDIR\app\DayShirube.exe" "" "$INSTDIR\app\DayShirube.exe"
  WriteRegStr HKCU "${APP_KEY}" "DisplayName" "${APP_LABEL}"
  WriteRegStr HKCU "${APP_KEY}" "DisplayVersion" "${APP_VERSION}"
  WriteRegStr HKCU "${APP_KEY}" "Publisher" "Silentium Works"
  WriteRegStr HKCU "${APP_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APP_KEY}" "DisplayIcon" "$INSTDIR\app\DayShirube.exe"
  WriteRegStr HKCU "${APP_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${APP_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APP_KEY}" "NoRepair" 1
  WriteRegStr HKCU "${APP_KEY}" "InstallerLanguage" "$LANGUAGE"
  Goto done
restore:
  !insertmacro SwapDirectory previous app
failed:
  MessageBox MB_OK|MB_ICONSTOP "$(InstallFailed)" /SD IDOK
  SetErrorLevel 5
  Quit
done:
SectionEnd

Section /o "$(DesktopName)"
  CreateShortCut "$DESKTOP\${APP_LABEL}.lnk" "$INSTDIR\app\DayShirube.exe" "" "$INSTDIR\app\DayShirube.exe"
SectionEnd

Section "-Finalize"
  System::Call 'kernel32::CloseHandle(p $UseLock)'
SectionEnd

Section "Uninstall"
  SetOutPath "$TEMP"
  Delete "$SMPROGRAMS\${APP_LABEL}.lnk"
  Delete "$DESKTOP\${APP_LABEL}.lnk"
  Delete "$SMSTARTUP\${APP_LABEL}.lnk"
  RMDir /r "$INSTDIR\app"
  RMDir /r "$INSTDIR\incoming"
  RMDir /r "$INSTDIR\previous"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${APP_KEY}"
SectionEnd
