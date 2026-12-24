@echo off
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\TabloPont.lnk" 2>nul
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*TabloPont\tablo-pont.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
rmdir /s /q "%LOCALAPPDATA%\TabloPont" 2>nul
echo Pont desinstalle.
pause
