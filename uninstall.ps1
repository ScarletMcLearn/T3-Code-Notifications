# Stops the watcher and removes everything install.ps1 added. T3 Code itself is never touched.
Get-CimInstance Win32_Process -Filter "Name='node.exe' OR Name='powershell.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains("$PSScriptRoot\src\") } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'T3CodeNotifier' -ErrorAction SilentlyContinue
Remove-Item -Path 'HKCU:\Software\Classes\AppUserModelId\T3Code.Notifier' -Recurse -ErrorAction SilentlyContinue
Remove-Item -Path (Join-Path $PSScriptRoot 'start-hidden.vbs') -ErrorAction SilentlyContinue
'Uninstalled. Re-enable native notifications in T3 Code Settings if wanted.'
