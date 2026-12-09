param([Parameter(Mandatory=$true)][string]$Setup, [switch]$LegacyBrand)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$Setup = (Resolve-Path $Setup).Path
$base = Join-Path $env:LOCALAPPDATA 'Programs\Afterglow Watch'
$app = Join-Path $base 'client\Afterglow.exe'
$uninstall = Join-Path $base 'Uninstall.exe'
$desktop = [Environment]::GetFolderPath('DesktopDirectory', 'Create')
$programs = [Environment]::GetFolderPath('Programs', 'Create')
if (!$desktop -or !$programs) { throw 'Windows did not resolve current-user Known Folders.' }
$brand = if ($LegacyBrand) { 'Afterglow Watch' } else { 'Lanowatch' }
$desktopLink = Join-Path $desktop "$brand.lnk"
$startLink = Join-Path $programs "$brand\$brand.lnk"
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
    Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class WizardTest {
    private delegate bool Walk(IntPtr window, IntPtr param);
    [DllImport("user32.dll")] private static extern bool EnumWindows(Walk cb, IntPtr param);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, Walk cb, IntPtr param);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", EntryPoint="SendMessageTimeoutW", CharSet=CharSet.Unicode)]
    private static extern IntPtr GetControlText(IntPtr hwnd, uint message, UIntPtr max, StringBuilder value, uint flags, uint timeout, out UIntPtr result);
    [DllImport("user32.dll")] private static extern int GetDlgCtrlID(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wparam, IntPtr lparam);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint msg, IntPtr wparam, IntPtr lparam);

    private static string Text(IntPtr window) {
        var b = new StringBuilder(512);
        UIntPtr ignored;
        GetControlText(window, 0x000D, (UIntPtr)b.Capacity, b, 2, 300, out ignored);
        return b.ToString();
    }
    public static IntPtr Find(int pid, string label, bool prefix, bool topLevel) {
        IntPtr found = IntPtr.Zero;
        EnumWindows((root, p) => {
            uint owner;
            GetWindowThreadProcessId(root, out owner);
            if (owner != pid || !IsWindowVisible(root)) return true;
            EnumChildWindows(root, (window, _) => {
                if (!IsWindowVisible(window)) return true;
                string name = Text(window).Replace("&", "").Trim();
                if (prefix ? name.StartsWith(label, StringComparison.OrdinalIgnoreCase) :
                             name.Equals(label, StringComparison.OrdinalIgnoreCase)) {
                    found = topLevel ? root : window;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found == IntPtr.Zero;
        }, IntPtr.Zero);
        return found;
    }
    public static int Id(IntPtr hwnd) { return GetDlgCtrlID(hwnd); }
}
"@
    $dialog = Start-Process -FilePath $Setup -PassThru
    try {
        $window = [IntPtr]::Zero
        $next = [IntPtr]::Zero
        for ($i=0; $i -lt 100; $i++) {
            $window = [WizardTest]::Find($dialog.Id,'Next', $true,$true)
            $next = [WizardTest]::Find($dialog.Id,'Next', $true,$false)
            if ($window -ne [IntPtr]::Zero -and $next -ne [IntPtr]::Zero) { break }
            Start-Sleep -Milliseconds 250
        }
        if ($next -eq [IntPtr]::Zero) { throw 'The interactive installer did not reach its Welcome page.' }
        [void][WizardTest]::SetForegroundWindow($window)
        # Standard button-click notification to this test installer's visible window only.
        if (![WizardTest]::PostMessage($window,0x111,[IntPtr]([WizardTest]::Id($next)),$next)) {
            throw 'Cannot advance the interactive setup wizard.'
        }
        $option = [IntPtr]::Zero
        for ($i=0; $i -lt 50; $i++) {
            $option=[WizardTest]::Find($dialog.Id,'Create a desktop shortcut',$false,$false)
            if ($option -ne [IntPtr]::Zero) { break }
            Start-Sleep -Milliseconds 200
        }
        if ($option -eq [IntPtr]::Zero) { throw 'Interactive setup did not show Create a desktop shortcut.' }
        if ([WizardTest]::SendMessage($option,0xF0,[IntPtr]::Zero,[IntPtr]::Zero).ToInt32() -ne 1) {
            throw 'Desktop shortcut option was not checked by default.'
        }
        Write-Host 'The visible interactive Create a desktop shortcut checkbox is checked by default.'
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
if ($running.Count -eq 0) { throw 'The actual Desktop shortcut did not open the expected client window.' }
foreach ($p in $running) {
    [void]$p.CloseMainWindow()
    if (!$p.WaitForExit(7000)) { Stop-Process -Id $p.Id -Force }
}
Write-Host 'Launching the real Desktop .lnk opened the installed client window.'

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
