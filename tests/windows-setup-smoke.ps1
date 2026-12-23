param(
    [Parameter(Mandatory = $true)][string]$Setup,
    [string]$PreviousSetup,
    [switch]$SkipDesktop,
    [switch]$CheckWindowContent
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$Setup = (Resolve-Path -LiteralPath $Setup).Path
if ($PreviousSetup) { $PreviousSetup = (Resolve-Path -LiteralPath $PreviousSetup).Path }
$install = Join-Path $env:LOCALAPPDATA 'Programs\DayShirubePreview'
$uninstall = Join-Path $install 'Uninstall.exe'
$app = Join-Path $install 'app\DayShirube.exe'
$arp = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\DayShirubePreview'
$preferences = 'HKCU:\Software\DayShirubePreview\Desktop'
if ((Test-Path $install) -or (Test-Path $arp) -or (Test-Path $preferences)) {
    throw 'A preview is already installed or has settings for this Windows user. Use a separate test user.'
}

$fixture = Join-Path ([IO.Path]::GetTempPath()) ('DayShirube smoke ' + [Guid]::NewGuid().ToString('N'))
$workspace = Join-Path $fixture '日本語 Workspace'
$portFile = Join-Path $workspace '.bridge\desktop-port'
$desktop = $null
$savedEnvironment = @{}
foreach ($name in @('USERPROFILE', 'BRIDGE_HOME', 'WEBVIEW2_USER_DATA_FOLDER', 'WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', 'PATH')) {
    $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}

function Wait-For([scriptblock]$Condition, [string]$Description) {
    for ($i = 0; $i -lt 120; $i++) {
        if (& $Condition) { return }
        Start-Sleep -Milliseconds 250
    }
    throw "Timed out: $Description"
}

function Invoke-Setup([string]$Path) {
    Write-Output "Installing $(Split-Path -Leaf $Path)"
    $result = Start-Process -FilePath $Path -ArgumentList '/S' -PassThru
    if (!$result.WaitForExit(180000)) { throw 'Setup timed out.' }
    if ($result.ExitCode -ne 0) { throw "Setup exit code $($result.ExitCode)." }
    if (!(Test-Path $app) -or !(Test-Path $arp)) { throw 'Application or Windows uninstall registration missing.' }
}

function Invoke-Uninstall {
    $result = Start-Process -FilePath $uninstall -ArgumentList '/S' -PassThru
    if (!$result.WaitForExit(180000)) { throw 'Uninstall timed out.' }
    Wait-For { !(Test-Path $arp) -and !(Test-Path $app) } 'Uninstall registration and files removed'
}

function Start-Desktop([switch]$WithGit) {
    try {
        $git = Get-Command git.exe -ErrorAction SilentlyContinue
        $env:USERPROFILE = Join-Path $fixture 'home'
        $env:BRIDGE_HOME = $workspace
        $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $fixture 'WebView2'
        if ($CheckWindowContent) { $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--force-renderer-accessibility=complete' }
        $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
        if ($WithGit -and $git) {
            $env:PATH += ";" + (Split-Path -Parent $git.Source)
            & $git.Source -C $workspace init --quiet
            if ($LASTEXITCODE -ne 0) { throw 'Could not initialize the test workspace for backup.' }
        }
        $process = Start-Process -FilePath $app -PassThru
    } finally {
        foreach ($name in $savedEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process') }
    }
    Wait-For {
        $process.Refresh()
        if ($process.HasExited) { throw 'Desktop process exited during startup.' }
        (Test-Path $portFile) -and $process.MainWindowTitle -eq 'DayShirube' -and
            [bool](Get-NetTCPConnection -LocalPort ([int](Get-Content $portFile -Raw)) -State Listen -ErrorAction SilentlyContinue)
    } 'DayShirube window and managed listener'
    return $process
}

function Assert-FirstScreen($process) {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $scope = [Windows.Automation.TreeScope]::Descendants
    $all = [Windows.Automation.Condition]::TrueCondition
    Wait-For {
        $process.Refresh()
        $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        foreach ($node in $window.FindAll($scope, $all)) {
            if ($node.Current.Name -in @('DayShirube へようこそ', 'Welcome to DayShirube', 'はじめに', 'Getting started')) {
                return $true
            }
        }
        return $false
    } 'WebView2 renders the first-run page'
}

# The page must start below the application menu, not underneath it.
function Assert-PageBelowMenu($process) {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $type = [Windows.Automation.AutomationElement]::ControlTypeProperty
    $name = [Windows.Automation.AutomationElement]::NameProperty
    $isMenu = New-Object Windows.Automation.AndCondition(
        (New-Object Windows.Automation.PropertyCondition($type, [Windows.Automation.ControlType]::MenuItem)),
        (New-Object Windows.Automation.PropertyCondition($name, 'DayShirube')))
    $notTitle = New-Object Windows.Automation.NotCondition(
        (New-Object Windows.Automation.PropertyCondition($type, [Windows.Automation.ControlType]::TitleBar)))
    $found = @{}
    Wait-For {
        $process.Refresh()
        $window = [Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
        $found.Menu = $window.FindFirst([Windows.Automation.TreeScope]::Descendants, $isMenu)
        $children = $window.FindAll([Windows.Automation.TreeScope]::Children, $notTitle)
        $found.Pages = @($children |
            Where-Object { $_.Current.BoundingRectangle.Height -gt 100 })   # everything but the menu row
        if (!$found.Menu -and $found.Pages.Count -gt 0) {
            # WinForms can expose the menu strip as a single pane.
            $page = $found.Pages[0].Current.BoundingRectangle
            $found.Menu = $children | Where-Object {
                $rect = $_.Current.BoundingRectangle
                $_.Current.ControlType -eq [Windows.Automation.ControlType]::Pane -and
                    $rect.Height -gt 0 -and $rect.Height -le 100 -and [Math]::Abs($rect.Width - $page.Width) -le 3
            } | Select-Object -First 1
        }
        $found.Menu -and $found.Pages.Count -gt 0
    } 'Application menu and page area'
    $bottom = $found.Menu.Current.BoundingRectangle.Bottom
    foreach ($page in $found.Pages) {
        $top = $page.Current.BoundingRectangle.Top
        if ($top -lt $bottom) { throw "The menu covers the top of the page (menu ends at $bottom, page starts at $top)." }
    }
}

function Assert-DesktopDpi($process) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DesktopDpi {
    [DllImport("user32.dll")]
    public static extern IntPtr GetWindowDpiAwarenessContext(IntPtr window);
    [DllImport("user32.dll")]
    public static extern bool AreDpiAwarenessContextsEqual(IntPtr left, IntPtr right);
}
'@
    $context = [DesktopDpi]::GetWindowDpiAwarenessContext($process.MainWindowHandle)
    if (![DesktopDpi]::AreDpiAwarenessContextsEqual($context, [IntPtr](-4))) {
        throw 'The installed desktop window must use PerMonitorV2 DPI awareness.'
    }
}

function Invoke-UiRequest([string]$Language, [bool]$WithFocus, [string]$HostHeader) {
    $desktopPort = [int](Get-Content $portFile -Raw)
    $request = [Net.HttpWebRequest]::Create("http://127.0.0.1:$desktopPort/api/ui")
    $request.Proxy = $null
    $request.Timeout = 5000
    $request.Method = 'POST'
    if ($HostHeader) { $request.Host = $HostHeader }
    if ($WithFocus) { $request.Headers['X-Focus'] = '1' }
    $request.ContentType = 'application/json'
    $bytes = [Text.Encoding]::UTF8.GetBytes((@{ language = $Language } | ConvertTo-Json -Compress))
    $request.ContentLength = $bytes.Length
    $stream = $request.GetRequestStream()
    try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
    try { $response = $request.GetResponse() } catch [Net.WebException] { $response = $_.Exception.Response }
    if ($null -eq $response) { throw 'The local UI endpoint did not respond.' }
    try { return [int]$response.StatusCode } finally { $response.Dispose() }
}

function Assert-BackendStopped {
    $ownedPort = [int](Get-Content $portFile -Raw)
    Wait-For { !(Get-NetTCPConnection -LocalPort $ownedPort -State Listen -ErrorAction SilentlyContinue) } 'Owned backend stopped'
}

function Assert-BackgroundWindow($process) {
    if (!('DesktopWindowCommands' -as [type])) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DesktopWindowCommands {
    [DllImport("user32.dll")]
    public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
}
'@
    }
    $port = [int](Get-Content $portFile -Raw)
    $backend = (Get-NetTCPConnection -LocalPort $port -State Listen).OwningProcess
    # This is the title bar's Close command. Process.CloseMainWindow sends WM_CLOSE directly.
    if (![DesktopWindowCommands]::PostMessage($process.MainWindowHandle, 0x0112, [IntPtr]0xF060, [IntPtr]::Zero)) {
        throw 'Could not close the desktop window.'
    }
    Wait-For {
        $process.Refresh()
        if ($process.HasExited) { throw 'Closing the window exited the desktop.' }
        $process.MainWindowHandle -eq [IntPtr]::Zero
    } 'Desktop window hidden'
    if ((Get-NetTCPConnection -LocalPort $port -State Listen).OwningProcess -ne $backend) {
        throw 'Background mode replaced the managed backend.'
    }
    $result = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$port/api/memo" -TimeoutSec 10 -UseBasicParsing `
        -Headers @{ 'X-Focus' = '1' } -ContentType 'application/json' -Body '{"action":"save","text":"Background save check"}'
    if (!$result.memo.id) { throw 'The hidden desktop did not acknowledge saving a memo.' }
    if (Get-Command git.exe -ErrorAction SilentlyContinue) {
        & git.exe -C $workspace cat-file -e "HEAD:data/memos/$($result.memo.id).md"
        if ($LASTEXITCODE -ne 0) { throw 'The memo was not backed up in Git.' }
        Write-Output 'Background memo save and Git backup succeeded.'
    }
    $second = Start-Process -FilePath $app -PassThru
    if (!$second.WaitForExit(10000) -or $second.ExitCode -ne 0) { throw 'Second launch did not hand off to the desktop.' }
    Wait-For {
        $process.Refresh()
        !$process.HasExited -and $process.MainWindowHandle -ne [IntPtr]::Zero
    } 'Second launch restored the original desktop window'
}

function Exit-Desktop($process) {
    if (!$process.CloseMainWindow() -or !$process.WaitForExit(25000)) { throw 'Desktop did not stop on WM_CLOSE.' }
}

function Assert-ReleaseSelection {
    $assembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes($app))
    $static = [Reflection.BindingFlags]::NonPublic -bor [Reflection.BindingFlags]::Static
    $instance = [Reflection.BindingFlags]::NonPublic -bor [Reflection.BindingFlags]::Instance
    $selector = $assembly.GetType('WindowsUpdate').GetMethod('SelectRelease', $static)
    $digest = 'a' * 64
    $base = 'https://github.com/dayshirube/DayShirube/releases/download'
    $rows = @(
        @{ tag_name='v9.0.0'; prerelease=$true; draft=$false; assets=@(@{name='DayShirube-Setup.exe';browser_download_url="$base/v9.0.0/DayShirube-Setup.exe"}) },
        @{ tag_name='v8.0.0'; prerelease=$false; draft=$true; assets=@(@{name='DayShirube-Setup.exe';browser_download_url="$base/v8.0.0/DayShirube-Setup.exe"}) },
        @{ tag_name='v7.0.0'; prerelease=$false; draft=$false; assets=@(@{name='DayShirube-Setup.exe';browser_download_url='https://example.com/DayShirube-Setup.exe'}) },
        @{ tag_name='v3.0.0'; prerelease=$false; draft=$false; assets=@(@{name='DayShirube-Setup.exe';browser_download_url="$base/v3.0.0/DayShirube-Setup.exe";digest="sha256:$digest"}) },
        @{ tag_name='v2.0.0'; prerelease=$false; draft=$false; assets=@(@{name='DayShirube-Setup.exe';browser_download_url="$base/v2.0.0/DayShirube-Setup.exe"}) }
    )
    $json = [string]::Copy((ConvertTo-Json -InputObject $rows -Depth 8 -Compress))
    $methodArgs = [object[]]@($json, [version]::new(1, 7, 3))
    $found = $selector.Invoke($null, $methodArgs)
    if ($null -eq $found -or $found.GetType().GetField('Version', $instance).GetValue($found).ToString() -ne '3.0.0' -or
        $found.GetType().GetField('Sha256', $instance).GetValue($found) -ne $digest) {
        throw 'Update filter did not select the correct stable release and SHA-256.'
    }
}

try {
    New-Item -ItemType Directory -Path (Join-Path $fixture 'home') -Force | Out-Null
    $localSetup = Join-Path $fixture 'DayShirube-Setup.exe'
    Copy-Item -LiteralPath $Setup -Destination $localSetup
    $Setup = $localSetup
    if ($PreviousSetup) {
        $localPrevious = Join-Path $fixture 'DayShirube-Previous-Setup.exe'
        Copy-Item -LiteralPath $PreviousSetup -Destination $localPrevious
        $PreviousSetup = $localPrevious
    }
    Invoke-Setup $(if ($PreviousSetup) { $PreviousSetup } else { $Setup })
    $shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) 'DayShirube Preview.lnk'
    if (!(Test-Path $shortcut)) { throw 'Start menu shortcut missing.' }
    $firstVersion = (Get-ItemProperty $arp).DisplayVersion

    if (!$SkipDesktop) {
        $desktop = Start-Desktop
        Assert-PageBelowMenu $desktop
        if ($CheckWindowContent) { Assert-FirstScreen $desktop }
        $desktopPort = [int](Get-Content $portFile -Raw)
        $addresses = @(Get-NetTCPConnection -LocalPort $desktopPort -State Listen | Select-Object -ExpandProperty LocalAddress)
        if ($addresses -ne '127.0.0.1') { throw 'The desktop server bound outside IPv4 loopback.' }
        if ((Invoke-UiRequest 'en' $false '') -ne 403 -or (Invoke-UiRequest 'en' $true 'example.invalid') -ne 403) {
            throw 'An unsafe local API request was accepted.'
        }
        if ((Invoke-UiRequest 'en' $true '') -ne 200 -or (Invoke-UiRequest 'ja' $true '') -ne 200) {
            throw 'English or Japanese preference could not be saved.'
        }
        $second = Start-Process -FilePath $app -PassThru
        if (!$second.WaitForExit(10000) -or $second.ExitCode -ne 0 -or $desktop.HasExited) {
            throw 'Desktop single instance check failed.'
        }
        Exit-Desktop $desktop
        Assert-BackendStopped
        $desktop = Start-Desktop
        $desktop.Kill()
        $desktop.WaitForExit()
        Assert-BackendStopped
        $desktop = Start-Desktop
        Exit-Desktop $desktop
        Assert-BackendStopped
        if (!(Test-Path (Join-Path $workspace 'data\profile.yaml'))) { throw 'First run workspace not found.' }
    } else {
        New-Item -ItemType Directory -Path $workspace -Force | Out-Null
    }
    $sentinel = Join-Path $workspace 'data-retention-check.txt'
    Set-Content -LiteralPath $sentinel -Value 'keep this workspace' -Encoding UTF8
    Invoke-Setup $Setup
    $secondVersion = (Get-ItemProperty $arp).DisplayVersion
    if ($PreviousSetup -and [version]$secondVersion -le [version]$firstVersion) { throw 'The new release must have a higher version.' }
    if (!(Test-Path (Join-Path $install 'previous\DayShirube.exe'))) { throw 'No previous program payload after update.' }
    if ((Get-Content -LiteralPath $sentinel) -ne 'keep this workspace') { throw 'Update changed user data.' }
    if (!$SkipDesktop) {
        $desktop = Start-Desktop -WithGit
        Assert-DesktopDpi $desktop
        Assert-BackgroundWindow $desktop
        $desktop.Kill()
        $desktop.WaitForExit()
        Assert-BackendStopped
    }
    Invoke-Uninstall
    if (Test-Path $shortcut) { throw 'The Start menu shortcut survived uninstall.' }
    if ((Get-Content -LiteralPath $sentinel) -ne 'keep this workspace') { throw 'Uninstall changed user data.' }
    Invoke-Setup $Setup
    if ((Get-Content -LiteralPath $sentinel) -ne 'keep this workspace') { throw 'Reinstall changed user data.' }
    Write-Output "Install, update $firstVersion -> $secondVersion, uninstall and reinstall succeeded."
    if (!$SkipDesktop) { Write-Output 'First launch, single instance, background and restore, graceful exit and crash recovery succeeded.' }
    Assert-ReleaseSelection
    Write-Output 'Release filtering and SHA-256 metadata passed.'
} finally {
    Get-Process DayShirube -ErrorAction SilentlyContinue | Where-Object Path -eq $app | ForEach-Object {
        $_.Kill()
        $_.WaitForExit()
    }
    if (Test-Path $uninstall) { Invoke-Uninstall }
    Remove-Item -LiteralPath $preferences -Recurse -Force -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $fixture -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($name in $savedEnvironment.Keys) { [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process') }
}
