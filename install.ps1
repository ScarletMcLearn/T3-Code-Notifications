# Registers the toast identity and logon autostart (current user only), then starts the watcher.
$ErrorActionPreference = 'Stop'
$node = (Get-Command node.exe).Source
$app = 'HKCU:\Software\Classes\AppUserModelId\T3Code.Notifier'
New-Item -Path $app -Force | Out-Null
Set-ItemProperty -Path $app -Name DisplayName -Value 'T3 Code Notifier'

$vbs = Join-Path $PSScriptRoot 'start-hidden.vbs'
$script = Join-Path $PSScriptRoot 'src\notifier.js'
"CreateObject(""WScript.Shell"").Run """"""$node"""" """"$script"""""", 0, False" | Set-Content -Path $vbs -Encoding Unicode
Set-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'T3CodeNotifier' -Value "wscript.exe `"$vbs`""
Start-Process wscript.exe -ArgumentList "`"$vbs`""
'Installed. Set T3 Code Settings > notifications to Off to avoid duplicate alerts.'
