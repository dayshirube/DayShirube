# Sign the test package with a throwaway certificate, install it, use it and remove it. Run as an administrator on a test PC.
param([Parameter(Mandatory = $true)][string]$Package)

$ErrorActionPreference = 'Stop'
$name = 'DayShirube.StoreTest'
$publisher = 'CN=DayShirube Store Test'
$workspace = Join-Path $env:USERPROFILE 'DayShirube'
$registered = Join-Path $env:USERPROFILE '.config\bridge\home'
if ((Test-Path $workspace) -or (Test-Path $registered) -or (Get-AppxPackage $name)) {
    throw 'DayShirube is already used by this Windows user. Use a separate test user.'
}

function Wait-For([scriptblock]$Condition, [string]$Description, [int]$Seconds = 90) {
    for ($i = 0; $i -lt $Seconds * 2; $i++) {
        if (& $Condition) { return }
        Start-Sleep -Milliseconds 500
    }
    throw "Timed out: $Description"
}

function Get-Desktop($installed) {
    Get-Process DayShirube -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$($installed.InstallLocation)\*" }
}

$certificate = $null
$fixture = Join-Path ([IO.Path]::GetTempPath()) ('DayShirube store ' + [Guid]::NewGuid().ToString('N'))
try {
    New-Item -ItemType Directory -Path $fixture | Out-Null
    $signed = Join-Path $fixture 'DayShirube.msix'
    Copy-Item -LiteralPath $Package -Destination $signed
    $certificate = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature -FriendlyName $name `
        -CertStoreLocation Cert:\CurrentUser\My -TextExtension @('2.5.29.37={text}1.3.6.1.5.5.7.3.3', '2.5.29.19={text}')
    $public = Join-Path $fixture 'test.cer'
    Export-Certificate -Cert $certificate -FilePath $public | Out-Null
    Import-Certificate -FilePath $public -CertStoreLocation Cert:\LocalMachine\TrustedPeople | Out-Null
    $signtool = Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\10.*\x64\signtool.exe" |
        Sort-Object { [version]$_.Directory.Parent.Name } | Select-Object -Last 1
    & $signtool.FullName sign /fd SHA256 /sha1 $certificate.Thumbprint $signed
    if ($LASTEXITCODE -ne 0) { throw 'Could not sign the test package.' }

    Add-AppxPackage -Path $signed
    $installed = Get-AppxPackage $name
    if (!$installed) { throw 'The package is not installed.' }
    Write-Output "Installed $($installed.PackageFullName)"

    Start-Process explorer.exe "shell:AppsFolder\$($installed.PackageFamilyName)!DayShirube"
    $portFile = Join-Path $workspace '.bridge\desktop-port'
    Wait-For { Test-Path $portFile } 'The first launch makes the workspace in the user profile'
    $port = [int](Get-Content $portFile -Raw)
    $memo = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/memo" -TimeoutSec 10 -UseBasicParsing `
        -Headers @{ 'X-Focus' = '1' } -ContentType 'application/json' -Body '{"action":"save","text":"Store package check"}'
    if (!$memo.memo.id) { throw 'The Store copy did not save a memo.' }
    $listener = Get-Process -Id (Get-NetTCPConnection -LocalPort $port -State Listen).OwningProcess
    if ($listener.Path -notlike "$($installed.InstallLocation)\*") { throw 'The server does not run from the package.' }
    $desktop = Get-Desktop $installed
    Wait-For { $desktop.Refresh(); $desktop.MainWindowHandle -ne [IntPtr]::Zero } 'Desktop window'
    if (Test-Path (Join-Path $env:LOCALAPPDATA 'DayShirube\Workspace')) { throw 'The workspace went to AppData.' }

    $desktop | Stop-Process -Force
    Wait-For { !(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) } 'Server stopped'
    Remove-AppxPackage $installed.PackageFullName
    if (Get-AppxPackage $name) { throw 'The package survived uninstall.' }
    if (!(Test-Path (Join-Path $workspace "data\memos\$($memo.memo.id).md"))) { throw 'Uninstall removed user data.' }
    Write-Output 'Install, first launch, save, uninstall and data retention succeeded.'
} finally {
    $installed = Get-AppxPackage $name
    if ($installed) {
        Get-Desktop $installed | Stop-Process -Force
        Remove-AppxPackage $installed.PackageFullName
    }
    if ($certificate) {
        Remove-Item "Cert:\LocalMachine\TrustedPeople\$($certificate.Thumbprint)", "Cert:\CurrentUser\My\$($certificate.Thumbprint)" -ErrorAction SilentlyContinue
    }
    Get-Content (Join-Path $workspace '.bridge\serve.log') -Tail 20 -ErrorAction SilentlyContinue
    foreach ($path in $workspace, $registered, $fixture) { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction SilentlyContinue }
}
