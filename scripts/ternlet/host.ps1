# Run from a project checkout in PowerShell 7. Only the freshly created
# profile is used. Ternlet 1.23 and later review writes natively.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][uri] $Url,
    [string] $Exe,
    [string] $Journey = 'tests/host/journey.mjs'
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw 'Ternlet integration needs Windows and WebView2.' }
if (!$Url.IsAbsoluteUri -or $Url.UserInfo -or
    !(($Url.Scheme -eq 'https' -and $Url.Host -like '*.github.io') -or
      ($Url.Scheme -eq 'http' -and $Url.Host -in '127.0.0.1', 'localhost'))) {
    throw 'Use an explicit GitHub Pages or HTTP loopback studio URL.'
}
if (!$Exe) {
    $Exe = @('Programs\Ternlet\ternlet.exe','Programs\mcpbrowser\ternlet.exe') |
        ForEach-Object {Join-Path $env:LOCALAPPDATA $_} |
        Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } |
        Select-Object -First 1
}
if (!$Exe) { throw 'Set -Exe to the installed ternlet.exe.' }
$Exe = (Resolve-Path -LiteralPath $Exe).Path
$Journey = (Resolve-Path -LiteralPath $Journey).Path
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$out = Join-Path $root ('.test\ternlet-' + [guid]::NewGuid().ToString('N'))
$profile = Join-Path $out 'Ternlet\Profiles\Default'
New-Item -ItemType Directory -Path $profile -Force | Out-Null
$version = [version](Get-Item -LiteralPath $Exe).VersionInfo.FileVersion
$legacy = $version -lt [version]'1.23.0'
$settings = @{
    edgeImportDismissed = $true
    restoreSession = $true
    autoUpdate = @{ autoCheck = $false }
    approvalTimeoutSecs = if ($legacy) { 15 } else { 45 }
    agentAttentionSound = $false
    agentAttentionTaskbar = $false
}
if ($legacy) {
    $settings.approvedOrigins = @($Url.GetLeftPart([UriPartial]::Authority))
} elseif ((Split-Path -Leaf $Journey) -ne 'monitor.mjs') {
    Write-Output 'External edits need individual review. For unattended sound checks use ?example=aria with tests/host/monitor.mjs.'
}
$settings | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 -LiteralPath (Join-Path $profile 'settings.json')
@{
    tabs = @(@{url = $Url.AbsoluteUri; title = 'Kinetic Studio integration'})
    activeIndex = 0
} | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 -LiteralPath (Join-Path $profile 'session.json')
$log = Join-Path $out 'host.log'
$errLog = Join-Path $out 'host.err'
$prior = @{}
foreach ($key in @('LOCALAPPDATA','APPDATA','RUST_LOG','WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS','WEBVIEW2_USER_DATA_FOLDER')) {
    $prior[$key] = [Environment]::GetEnvironmentVariable($key)
}
try {
    $env:LOCALAPPDATA = $out
    $env:APPDATA = $out
    $env:RUST_LOG = 'info'
    $env:WEBVIEW2_USER_DATA_FOLDER = $null
    $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=0 --remote-debugging-address=127.0.0.1 --mute-audio'
    $app = Start-Process -FilePath $Exe -WorkingDirectory $out -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $errLog -PassThru
} finally {
    foreach ($key in $prior.Keys) { [Environment]::SetEnvironmentVariable($key,$prior[$key]) }
}
try {
    $until = (Get-Date).AddSeconds(40)
    do {
        Start-Sleep -Milliseconds 250
        if ($app.HasExited -or (Get-Date) -gt $until) { throw "Ternlet did not start its two test endpoints. Inspect $out" }
        $portFile = Get-ChildItem -LiteralPath $out -Filter DevToolsActivePort -File -Recurse | Select-Object -First 1
        $data = (Get-Content -LiteralPath $log,$errLog -Raw) -join "`n"
    } until ($portFile -and $data -match 'stdio-bridge tcp://127\.0\.0\.1:(\d+)')
    $port = [int]$Matches[1]
    $listener = Get-NetTCPConnection -LocalPort $port -State Listen
    if ($listener.OwningProcess -ne $app.Id -or $listener.LocalAddress -ne '127.0.0.1') { throw 'Unexpected hub owner.' }
    $uiPort = [int](Get-Content -LiteralPath $portFile.FullName -First 1)
    $uiListener = Get-NetTCPConnection -LocalPort $uiPort -State Listen
    $child = Get-CimInstance Win32_Process -Filter "ProcessId=$($uiListener.OwningProcess)"
    if ($uiListener.LocalAddress -ne '127.0.0.1' -or $child.ParentProcessId -ne $app.Id -or $child.Name -ne 'msedgewebview2.exe') {
        throw 'Unexpected WebView2 endpoint owner.'
    }
    Write-Output "Ternlet $((Get-Item -LiteralPath $Exe).VersionInfo.FileVersion) opening $($Url.AbsoluteUri) in a disposable profile."
    node (Join-Path $PSScriptRoot 'runner.mjs') $Exe $port $uiPort $Url.AbsoluteUri $Journey $out
    if ($LASTEXITCODE) { throw "Ternlet journey failed. Inspect $out" }
} finally {
    if (!$app.HasExited) {
        $null = $app.CloseMainWindow()
        if (!$app.WaitForExit(5000)) { $app.Kill() }
    }
}
