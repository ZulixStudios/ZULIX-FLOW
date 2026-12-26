; ZULIX FLOW branded installer. Included by electron-builder before its pages are declared.
!include nsDialogs.nsh
!include LogicLib.nsh
!include FileFunc.nsh

!define ZBG "0D1117"
!define ZPANEL "151A22"
!define ZTEXT "E6EDF3"
!define ZMUTED "8B949E"

!define MUI_BGCOLOR "${ZBG}"
!define MUI_TEXTCOLOR "${ZTEXT}"
!define MUI_LICENSEPAGE_BGCOLOR "FFFFFF"
!define MUI_LICENSEPAGE_CHECKBOX
!define MUI_INSTFILESPAGE_COLORS "${ZTEXT} ${ZPANEL}"

; Native themed checkboxes ignore text colours, so drop the theme before colouring.
!macro zCheckColors HWND
  System::Call 'uxtheme::SetWindowTheme(p ${HWND}, w " ", w " ")'
  SetCtlColors ${HWND} "${ZTEXT}" "${ZBG}"
!macroend

!ifndef BUILD_UNINSTALLER
  Var zDirInput
  Var zDesktop
  Var zStartMenu
  Var zLaunch
  Var zDesktopBox
  Var zStartBox
  Var zLaunchBox
  Var zDefaultDir

  !define MUI_CUSTOMFUNCTION_GUIINIT zGuiInit
  Function zGuiInit
    SetCtlColors $HWNDPARENT "${ZTEXT}" "${ZBG}"
    GetDlgItem $0 $HWNDPARENT 1028
    SetCtlColors $0 "${ZMUTED}" "${ZBG}"
    GetDlgItem $0 $HWNDPARENT 1256
    SetCtlColors $0 "${ZMUTED}" "${ZBG}"
  FunctionEnd
!endif

!macro customHeader
  BrandingText "ZULIX FLOW ${VERSION}  |  ZULIX"
!macroend

; Per-user install: no administrator prompt and no "all users" page.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!macro customInit
  StrCpy $zDesktop ${BST_CHECKED}
  StrCpy $zStartMenu ${BST_CHECKED}
  StrCpy $zLaunch ${BST_CHECKED}
  StrCpy $zDefaultDir "$LOCALAPPDATA\Programs\ZULIX FLOW"
!macroend

; ---------- Screen 1: Welcome (and the show hook for Screen 2: License) ----------
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Welcome to ZULIX FLOW"
  !define MUI_WELCOMEPAGE_TEXT "Everything Flows. Development Simplified.$\r$\n$\r$\nAPI testing, collections, environments, a local mock server, JSON and XML tools and developer utilities in one desktop workspace.$\r$\n$\r$\nNo browser, Node.js or account required.$\r$\n$\r$\nSelect Continue to begin."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW zWelcomeShow
  !insertmacro MUI_PAGE_WELCOME
  Function zWelcomeShow
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:Continue"
    GetDlgItem $0 $HWNDPARENT 2
    SendMessage $0 ${WM_SETTEXT} 0 "STR:Exit"
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_SHOW zLicenseShow
  Function zLicenseShow
    GetDlgItem $0 $HWNDPARENT 2
    SendMessage $0 ${WM_SETTEXT} 0 "STR:Cancel"
    FindWindow $0 "#32770" "" $HWNDPARENT
    SetCtlColors $0 "${ZTEXT}" "${ZBG}"
    GetDlgItem $1 $0 1040
    SetCtlColors $1 "${ZTEXT}" "${ZBG}"
    GetDlgItem $1 $0 1006
    SetCtlColors $1 "${ZMUTED}" "${ZBG}"
    GetDlgItem $1 $0 1034
    !insertmacro zCheckColors $1
  FunctionEnd
!macroend

!macro customPageAfterChangeDir
  Page custom zDirPage zDirLeave
  Page custom zOptionsPage zOptionsLeave

  ; ---------- Screen 3: Installation location ----------
  Function zDirPage
    !insertmacro MUI_HEADER_TEXT "Installation location" "Choose where ZULIX FLOW will be installed."
    nsDialogs::Create 1018
    Pop $0
    SetCtlColors $0 "${ZTEXT}" "${ZBG}"
    ${NSD_CreateLabel} 0 4u 100% 20u "ZULIX FLOW will be installed in this folder. Your workspace data is stored separately in your Windows profile."
    Pop $1
    SetCtlColors $1 "${ZTEXT}" "${ZBG}"
    ${NSD_CreateText} 0 34u 76% 13u "$INSTDIR"
    Pop $zDirInput
    SetCtlColors $zDirInput "${ZTEXT}" "${ZPANEL}"
    ${NSD_CreateButton} 78% 33u 22% 15u "Browse..."
    Pop $1
    ${NSD_OnClick} $1 zBrowse
    ${NSD_CreateButton} 0 54u 40% 15u "Restore default location"
    Pop $1
    ${NSD_OnClick} $1 zRestore
    ${NSD_CreateLabel} 0 80u 100% 12u "Default: $zDefaultDir"
    Pop $1
    SetCtlColors $1 "${ZMUTED}" "${ZBG}"
    ${GetRoot} "$INSTDIR" $2
    ${DriveSpace} "$2\" "/D=F /S=M" $3
    ${NSD_CreateLabel} 0 96u 100% 12u "Required: about 320 MB     Available on $2  $3 MB"
    Pop $1
    SetCtlColors $1 "${ZMUTED}" "${ZBG}"
    nsDialogs::Show
  FunctionEnd

  Function zBrowse
    Pop $0
    ${NSD_GetText} $zDirInput $1
    nsDialogs::SelectFolderDialog "Select the installation folder" "$1"
    Pop $2
    ${If} $2 != error
      ${NSD_SetText} $zDirInput "$2"
    ${EndIf}
  FunctionEnd

  Function zRestore
    Pop $0
    ${NSD_SetText} $zDirInput "$zDefaultDir"
  FunctionEnd

  Function zDirLeave
    ${NSD_GetText} $zDirInput $1
    StrCpy $2 $1 2 1
    ${If} $2 != ":\"
      MessageBox MB_ICONEXCLAMATION "Enter a full folder path such as $zDefaultDir"
      Abort
    ${EndIf}
    ; Always install into a dedicated folder: the uninstaller removes it.
    ${GetFileName} "$1" $2
    ${If} $2 != "ZULIX FLOW"
      StrCpy $1 "$1\ZULIX FLOW"
    ${EndIf}
    StrCpy $INSTDIR $1
  FunctionEnd

  ; ---------- Screen 4: Options ----------
  Function zOptionsPage
    !insertmacro MUI_HEADER_TEXT "Installation options" "Choose shortcuts and what happens afterwards."
    nsDialogs::Create 1018
    Pop $0
    SetCtlColors $0 "${ZTEXT}" "${ZBG}"
    ${NSD_CreateCheckbox} 0 8u 100% 12u "Create a Desktop shortcut"
    Pop $zDesktopBox
    !insertmacro zCheckColors $zDesktopBox
    ${NSD_SetState} $zDesktopBox $zDesktop
    ${NSD_CreateCheckbox} 0 28u 100% 12u "Create a Start Menu shortcut"
    Pop $zStartBox
    !insertmacro zCheckColors $zStartBox
    ${NSD_SetState} $zStartBox $zStartMenu
    ${NSD_CreateCheckbox} 0 48u 100% 12u "Launch ZULIX FLOW after installation"
    Pop $zLaunchBox
    !insertmacro zCheckColors $zLaunchBox
    ${NSD_SetState} $zLaunchBox $zLaunch
    ${NSD_CreateLabel} 0 76u 100% 24u "Install to: $INSTDIR"
    Pop $1
    SetCtlColors $1 "${ZMUTED}" "${ZBG}"
    GetDlgItem $1 $HWNDPARENT 1
    SendMessage $1 ${WM_SETTEXT} 0 "STR:Install"
    nsDialogs::Show
  FunctionEnd

  Function zOptionsLeave
    ${NSD_GetState} $zDesktopBox $zDesktop
    ${NSD_GetState} $zStartBox $zStartMenu
    ${NSD_GetState} $zLaunchBox $zLaunch
  FunctionEnd

  ; ---------- Screen 5: Progress (show hook for the file install page) ----------
  !define MUI_PAGE_HEADER_TEXT "Installing ZULIX FLOW"
  !define MUI_PAGE_HEADER_SUBTEXT "Your developer workspace is being set up."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW zInstShow
  Function zInstShow
    FindWindow $0 "#32770" "" $HWNDPARENT
    SetCtlColors $0 "${ZTEXT}" "${ZBG}"
    GetDlgItem $1 $0 1006
    SetCtlColors $1 "${ZTEXT}" "${ZBG}"
    SendMessage $1 ${WM_SETTEXT} 0 "STR:Extracting application files and the bundled Chromium runtime..."
    GetDlgItem $1 $0 1004
    System::Call 'uxtheme::SetWindowTheme(p r1, w " ", w " ")'
    SendMessage $1 0x409 0 0x00F7812F ; PBM_SETBARCOLOR (BGR)
    SendMessage $1 0x2001 0 0x00221A15 ; PBM_SETBKCOLOR
  FunctionEnd
!macroend

!macro customFiles_x64
  SetDetailsPrint textonly
  DetailPrint "Application files copied. Registering ZULIX FLOW..."
  SetDetailsPrint none
!macroend

!macro customInstall
  SetDetailsPrint textonly
  DetailPrint "Configuring shortcuts and the uninstaller..."
  ${If} $zDesktop == ${BST_UNCHECKED}
    Delete "$newDesktopLink"
  ${EndIf}
  ${If} $zStartMenu == ${BST_UNCHECKED}
    Delete "$newStartMenuLink"
    StrCpy $launchLink "$appExe"
  ${EndIf}
  System::Call 'shell32::SHChangeNotify(i 0x8000000, i 0, p 0, p 0)'
  DetailPrint "Installation complete."
!macroend

; ---------- Screen 6: Complete ----------
!macro customFinishPage
  Function StartApp
    ${StdUtils.ExecShellAsUser} $0 "$launchLink" "open" ""
  FunctionEnd
  !define MUI_FINISHPAGE_TITLE "ZULIX FLOW is installed"
  !define MUI_FINISHPAGE_TEXT "Installation completed successfully.$\r$\n$\r$\nZULIX FLOW is ready. You can remove it at any time from Windows Settings > Apps."
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Launch ZULIX FLOW"
  !define MUI_FINISHPAGE_RUN_FUNCTION StartApp
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW zFinishShow
  !insertmacro MUI_PAGE_FINISH
  Function zFinishShow
    !insertmacro zCheckColors $mui.FinishPage.Run
    ${If} $zLaunch == ${BST_UNCHECKED}
      ${NSD_Uncheck} $mui.FinishPage.Run
    ${EndIf}
  FunctionEnd
!macroend
