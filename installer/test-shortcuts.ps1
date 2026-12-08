param([Parameter(Mandatory=$true)][string]$Setup)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Setup = (Resolve-Path $Setup).Path
$base = Join-Path $env:LOCALAPPDATA 'Programs\Afterglow Watch'
$app = Join-Path $base 'client\Afterglow.exe'
$uninstall = Join-Path $base 'Uninstall.exe'
$desktop = [Environment]::GetFolderPath('DesktopDirectory', 'Create')
$programs = [Environment]::GetFolderPath('Programs', 'Create')
if (!$desktop -or !$programs) { throw 'Windows did not resolve current-user Known Folders.' }
$desktopLink = Join-Path $desktop 'Afterglow Watch.lnk'
$startLink = Join-Path $programs 'Afterglow Watch\Afterglow Watch.lnk'
$shell = New-Object -ComObject WScript.Shell
function Invoke-Setup([string[]]$Switches) {
    $p = Start-Process -FilePath $Setup -ArgumentList $Switches -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Setup exited with code $($p.ExitCode)." }
}
function Assert-Link([string]$Link) {
    if (!(Test-Path -LiteralPath $Link -PathType Leaf)) { throw "Shortcut missing: $Link" }
    $shortcut = $shell.CreateShortcut($Link)
    if ($shortcut.TargetPath -ne $app -or !(Test-Path -LiteralPath $shortcut.TargetPath -PathType Leaf)) {
        throw "Shortcut target is not the installed client: $($shortcut.TargetPath)"
    }
    if ($shortcut.WorkingDirectory -ne (Split-Path -Parent $app)) {
        throw "Wrong shortcut working directory: $($shortcut.WorkingDirectory)"
    }
}
function Invoke-Uninstall {
    $p = Start-Process -FilePath $uninstall -ArgumentList '/S' -Wait -PassThru
    if ($p.ExitCode -ne 0) { throw "Uninstall exited with code $($p.ExitCode)." }
    if ((Test-Path -LiteralPath $desktopLink) -or (Test-Path -LiteralPath $startLink)) {
        throw 'Uninstall left an installer-owned shortcut.'
    }
}

function Assert-InteractiveChoice {
    Add-Type -AssemblyName UIAutomationClient
    Add-Type -AssemblyName UIAutomationTypes
    $dialog = Start-Process -FilePath $Setup -PassThru
    try {
        $window = $null
        for ($i=0; $i -lt 50; $i++) {
            $dialog.Refresh()
            if ($dialog.MainWindowHandle -ne 0) {
                $window = [System.Windows.Automation.AutomationElement]::FromHandle($dialog.MainWindowHandle)
                if ($window) { break }
            }
            Start-Sleep -Milliseconds 250
        }
        if (!$window) { throw 'The interactive installer did not display a window.' }
        $buttons = [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Button)
        $next = $window.FindAll([System.Windows.Automation.TreeScope]::Descendants, $buttons) |
            Where-Object { $_.Current.Name -match '^&?Next' } | Select-Object -First 1
        if (!$next) { throw 'The interactive wizard has no Next button.' }
        $next.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
        $name = [System.Windows.Automation.PropertyCondition]::new(
            [System.Windows.Automation.AutomationElement]::NameProperty,
            'Create a desktop shortcut')
        $option=$null
        for ($i=0; $i -lt 30; $i++) {
            $option=$window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,$name)
            if ($option) { break }
            Start-Sleep -Milliseconds 250
        }
        if (!$option) { throw 'The interactive wizard has no Desktop shortcut option.' }
        $toggle=$option.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern)
        if ($toggle.Current.ToggleState -ne [System.Windows.Automation.ToggleState]::On) {
            throw 'Desktop shortcut option was not checked by default.'
        }
        $toggle.Toggle()
        if ($toggle.Current.ToggleState -ne [System.Windows.Automation.ToggleState]::Off) {
            throw 'The interactive Desktop shortcut choice did not toggle.'
        }
        Write-Host 'Interactive Windows installer displayed the checked Desktop shortcut choice and accepted opt-out.'
    } finally {
        if (!$dialog.HasExited) {
            [void]$dialog.CloseMainWindow()
            if (!$dialog.WaitForExit(5000)) { Stop-Process -Id $dialog.Id -Force }
        }
    }
}

# Use the actual installer, including upgrade/reinstall preference transitions.
if ((Test-Path -LiteralPath $desktopLink) -or (Test-Path -LiteralPath $startLink) -or (Test-Path -LiteralPath $app)) {
    throw 'The Windows CI shortcut test requires a clean user profile.'
}
Assert-InteractiveChoice
Invoke-Setup @('/S')
Assert-Link $desktopLink
Assert-Link $startLink
Write-Host 'Clean default install: verified Desktop and Start Menu shortcut target and working directory.'

# Launch the Windows shell link itself, not just its target.
Start-Process -FilePath $desktopLink
$running = @()
for ($i=0; $i -lt 50; $i++) {
    $running = @(Get-Process -Name Afterglow -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app -and $_.MainWindowHandle -ne 0 })
    if ($running.Count -gt 0) { break }
    Start-Sleep -Milliseconds 400
}
if ($running.Count -eq 0) { throw 'The actual Desktop shortcut did not open an Afterglow window.' }
foreach ($p in $running) {
    [void]$p.CloseMainWindow()
    if (!$p.WaitForExit(7000)) { Stop-Process -Id $p.Id -Force }
}
Write-Host 'Launching the real Desktop .lnk opened the installed Afterglow window.'

Invoke-Setup @('/S','/NODESKTOP')
if (Test-Path -LiteralPath $desktopLink) { throw 'Opting out during reinstall left a Desktop shortcut.' }
Assert-Link $startLink
Invoke-Setup @('/S')
if (Test-Path -LiteralPath $desktopLink) { throw 'Setup did not remember the Desktop opt-out.' }
Assert-Link $startLink
Write-Host 'Reinstall opt-out removed the managed Desktop link, kept Start Menu, and persisted.'

Invoke-Uninstall
Invoke-Setup @('/S')
Assert-Link $desktopLink
Assert-Link $startLink
Invoke-Uninstall
Write-Host 'Verified uninstall removes both installer-owned shortcuts.'

# Leave a clean, default installation for the subsequent installed-client smoke.
Invoke-Setup @('/S')
Assert-Link $desktopLink
Assert-Link $startLink
