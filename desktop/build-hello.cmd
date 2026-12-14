@echo off
setlocal
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%i"
if not defined VSROOT exit /b 1
call "%VSROOT%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 1
cd /d "%~dp0"
if not exist generated mkdir generated
cl.exe /nologo /EHsc /std:c++20 /Zc:__cplusplus /O2 /MT /utf-8 /DUNICODE /D_UNICODE /Fogenerated\hello.obj /Fegenerated\hello.exe hello.cpp windowsapp.lib user32.lib
exit /b %errorlevel%
