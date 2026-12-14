# Open a URL in a private (incognito) window of the default browser.
# Used for the Claude sign-in: a private window has no account already signed in,
# so the user can pick the right Google account. Keep this file ASCII-only.
#   open_private.ps1 <url> [-DryRun]
param([Parameter(Mandatory = $true)][string]$Url, [switch]$DryRun)
$ErrorActionPreference = 'Stop'

function Get-DefaultBrowser {
    try {
        $progId = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice').ProgId
        $command = (Get-ItemProperty "Registry::HKEY_CLASSES_ROOT\$progId\shell\open\command").'(default)'
        if ($command -match '^"([^"]+)"' -or $command -match '^(\S+)') { return $Matches[1] }
    } catch { }
    return $null
}

$exe = Get-DefaultBrowser
$flag = $null
if ($exe) {
    switch -Regex ([IO.Path]::GetFileName($exe).ToLower()) {
        '^(chrome|brave|vivaldi|opera)\.exe$' { $flag = '--incognito' }
        '^msedge\.exe$' { $flag = '--inprivate' }
        '^firefox\.exe$' { $flag = '-private-window' }
    }
}
if (-not $flag) {      # unknown browser: Edge ships with Windows
    $edge = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
              "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
    if ($edge) { $exe = $edge; $flag = '--inprivate' }
}

if ($DryRun) { Write-Output "$exe $flag $Url"; exit 0 }
if ($exe -and $flag) { Start-Process -FilePath $exe -ArgumentList @($flag, "`"$Url`"") }
else { Start-Process $Url }      # last resort: a normal window
