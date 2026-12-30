# Shows toasts and plays sounds. Reads one JSON command per line on stdin (Windows PowerShell 5.1).
# Commands are handled one at a time, so sounds never overlap.
$ErrorActionPreference = 'Stop'
$AppId = 'T3Code.Notifier'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null

function Format-Xml([string]$s) {
    [Security.SecurityElement]::Escape(($s -replace '[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\uD800-\uDFFF]', ''))
}

$reader = New-Object IO.StreamReader([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
while ($null -ne ($line = $reader.ReadLine())) {
    try {
        $c = $line | ConvertFrom-Json
        if ($c.op -eq 'remove') {
            [Windows.UI.Notifications.ToastNotificationManager]::History.Remove($c.tag, 't3', $AppId)
            continue
        }
        if ($c.toast) {
            $link = Format-Xml $c.link
            $sticky = ''; $actions = ''
            if ($c.sticky) {
                $sticky = ' scenario="reminder"'
                $actions = "<actions><action content=`"Open thread`" activationType=`"protocol`" arguments=`"$link`"/><action content=`"Dismiss`" activationType=`"system`" arguments=`"dismiss`"/></actions>"
            }
            $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
            $xml.LoadXml("<toast activationType=`"protocol`" launch=`"$link`"$sticky duration=`"long`"><visual><binding template=`"ToastGeneric`"><text>$(Format-Xml $c.title)</text><text>$(Format-Xml $c.thread)</text><text>$(Format-Xml $c.context)</text></binding></visual>$actions<audio silent=`"true`"/></toast>")
            $toast = New-Object Windows.UI.Notifications.ToastNotification($xml)
            $toast.Tag = $c.tag
            $toast.Group = 't3'
            [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($AppId).Show($toast)
        }
        if ($c.sound) { (New-Object Media.SoundPlayer $c.sound).PlaySync() }
        [Console]::Out.WriteLine("ok $($c.tag)")
    } catch {
        [Console]::Out.WriteLine("error $($_.Exception.Message)")
    }
}
