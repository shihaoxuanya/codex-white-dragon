param(
    [switch]$Preview,
    # Failsafe for the animation window.
    [int]$TimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
$appId = 'OpenAI.Codex_2p2nqsd0c76g0!App'
$animationPath = Join-Path $PSScriptRoot 'animation.html'
$edgePath = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
$profileBase = Join-Path $env:LOCALAPPDATA 'CodexEclipseLauncher\EdgeProfile'
if ($Preview) { $profileBase += '-Preview' }
$logPath = Join-Path $env:LOCALAPPDATA 'CodexEclipseLauncher\launcher.log'
function Write-LaunchLog([string]$message) {
    try {
        $folder = Split-Path -Parent $logPath
        New-Item -ItemType Directory -Path $folder -Force | Out-Null
        if ((Test-Path -LiteralPath $logPath) -and (Get-Item -LiteralPath $logPath).Length -gt 262144) {
            Move-Item -LiteralPath $logPath -Destination ($logPath + '.old') -Force
        }
        $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff') + ' ' + $message + [Environment]::NewLine
        for ($retryWrite=0; $retryWrite -lt 3; $retryWrite++) {
            try { [IO.File]::AppendAllText($logPath,$line,[Text.Encoding]::UTF8); break }
            catch [IO.IOException] { Start-Sleep -Milliseconds 12 }
        }
    } catch { }
}

function Open-Codex {
    Start-Process -FilePath 'explorer.exe' -ArgumentList "shell:AppsFolder\$appId" | Out-Null
}
function Start-EclipseWindow {
    if (-not (Test-Path -LiteralPath $edgePath -PathType Leaf)) { throw 'Microsoft Edge is unavailable.' }
    $uri = ([System.Uri]$animationPath).AbsoluteUri + '?launcher=1'
    if ($Preview) { $uri += '&preview=1' } else { $uri += '&wait=1' }
    $options = @(
        '--app="' + $uri + '"'
        '--start-fullscreen'
        '--disable-background-mode'
        '--disable-backgrounding-occluded-windows'
        '--disable-renderer-backgrounding'
        '--disable-features=CalculateNativeWinOcclusion'
        '--autoplay-policy=no-user-gesture-required'
        '--no-first-run'
        '--no-default-browser-check'
    )

    # Chromium forwards a launch to the process already using a profile, then
    # exits without a window. Reuse only idle animation profiles. The mutex
    # serializes launches and the second attempt covers a race during shutdown.
    $busy = @(Get-CimInstance -ClassName Win32_Process -Filter "Name='msedge.exe' AND CommandLine LIKE '%CodexEclipseLauncher%'" -Property CommandLine -ErrorAction SilentlyContinue |
        ForEach-Object { $_.CommandLine })
    $slot = 0
    for ($attempt = 1; $attempt -le 2; $attempt++) {
        do {
            $slot++
            $profile = if ($slot -eq 1) { $profileBase } else { "$profileBase-$slot" }
            $pattern = '(?i)--user-data-dir="?'+[regex]::Escape($profile)+'(?:"|\s|$)'
        } while ($busy -match $pattern)
        New-Item -ItemType Directory -Path $profile -Force | Out-Null
        $argsForEdge = $options + @('--user-data-dir="' + $profile + '"')
        $process = Start-Process -FilePath $edgePath -ArgumentList $argsForEdge -PassThru
        $until = [DateTime]::UtcNow.AddSeconds(6)
        do {
            $process.Refresh()
            if ($process.HasExited) { break }
            $handle = $process.MainWindowHandle
            if ($null -ne $handle -and $handle -ne [IntPtr]::Zero -and -not $process.HasExited) {
                [CodexPreviewWindow]::MakeBorderless($handle)
                Write-LaunchLog "Edge window acquired; profileSlot=$slot pid=$($process.Id)"
                return [pscustomobject]@{ Process = $process; Handle = [IntPtr]$handle }
            }
            Start-Sleep -Milliseconds 40
        } while ([DateTime]::UtcNow -lt $until)
        Write-LaunchLog "No animation window; profileSlot=$slot exited=$($process.HasExited) attempt=$attempt"
        if (-not $process.HasExited) { $null = $process.CloseMainWindow() }
        $process.Dispose()
    }
    throw 'Animation window did not appear.'
}

function Initialize-WebPlayer {
    if ('CodexPreviewWindow' -as [type]) { return }
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CodexPreviewWindow {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    public delegate bool EnumChildProc(IntPtr h, IntPtr param);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("user32.dll", EntryPoint="SetWindowLongW")] public static extern int SetWindowLong(IntPtr h, int index, int value);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, EnumChildProc callback, IntPtr param);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder name, int size);
    [DllImport("user32.dll")] public static extern int SetWindowRgn(IntPtr h, IntPtr region, bool redraw);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateRectRgn(int l, int t, int r, int b);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
    static Rect last; static IntPtr lastWindow = IntPtr.Zero;
    public static void MakeBorderless(IntPtr h) {
        const int frame = 0x00C00000 | 0x00040000 | 0x00080000 | 0x00020000 | 0x00010000;
        SetWindowLong(h, -16, GetWindowLong(h, -16) & ~frame);
        SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x37);
    }
    public static void TrimToViewport(IntPtr h) {
        IntPtr child = IntPtr.Zero;
        EnumChildWindows(h, delegate(IntPtr c, IntPtr param) {
            var name = new System.Text.StringBuilder(128);
            GetClassName(c, name, name.Capacity);
            if (name.ToString() == "Chrome_RenderWidgetHostHWND") { child = c; return false; }
            return true;
        }, IntPtr.Zero);
        Rect root, view;
        if (child == IntPtr.Zero || !GetWindowRect(h, out root) || !GetWindowRect(child, out view)) return;
        Rect clip = new Rect { Left = view.Left-root.Left, Top = view.Top-root.Top, Right = view.Right-root.Left, Bottom = view.Bottom-root.Top };
        if (h == lastWindow && clip.Left == last.Left && clip.Top == last.Top && clip.Right == last.Right && clip.Bottom == last.Bottom) return;
        IntPtr region = CreateRectRgn(clip.Left, clip.Top, clip.Right, clip.Bottom);
        if (region == IntPtr.Zero) return;
        if (SetWindowRgn(h, region, true) == 0) { DeleteObject(region); return; }
        last = clip; lastWindow = h;
    }
}
'@
        try { $null = [CodexPreviewWindow]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { }
        try { $null = [CodexPreviewWindow]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch { }
}

function Start-ReadinessCheck([IntPtr]$windowHandle) {
    # Only inspect accessibility metadata; never read the editor's contents.
    Start-Job -ArgumentList ([long]$windowHandle) -ScriptBlock {
        param([long]$handle)
        try {
            Add-Type -AssemblyName UIAutomationClient
            Add-Type -AssemblyName UIAutomationTypes
            $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$handle)
            $condition = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
                [System.Windows.Automation.ControlType]::Edit)
            $samples = 0
            $until = [DateTime]::UtcNow.AddSeconds(40)
            while ([DateTime]::UtcNow -lt $until) {
                $found = $false
                $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
                foreach ($edit in $edits) {
                    $current = $edit.Current
                    if ($current.ClassName -like '*ProseMirror*' -and $current.IsEnabled -and -not $current.IsOffscreen) {
                        $found = $true
                        break
                    }
                }
                if ($found) { $samples++ } else { $samples = 0 }
                if ($samples -ge 2) { return $true }
                Start-Sleep -Milliseconds 750
            }
        } catch { }
        return $false
    }
}

function Initialize-EclipseHost {
    if ('Eclipse.Desktop' -as [type]) { return }
    Add-Type -AssemblyName WindowsBase,PresentationCore,PresentationFramework
    $refs = @('System.dll','System.Core.dll','System.Xaml.dll',[Windows.Window].Assembly.Location,
              [Windows.Media.MediaPlayer].Assembly.Location,[Windows.Threading.Dispatcher].Assembly.Location)
    Add-Type -Path (Join-Path $PSScriptRoot 'EclipseHost.cs') -ReferencedAssemblies $refs
    [Eclipse.Desktop]::PhysicalPixels()
}

function Test-ActivationDue([bool]$hasWindow, [int]$attempts, [double]$sinceLast) {
    # A fresh process can forward the request to an instance in the ~5s
    # interval between its window closing and its app server exiting.
    if ($hasWindow -or $attempts -ge 3) { return $false }
    if ($attempts -eq 0) { return $true }
    if ($attempts -eq 1) { return $sinceLast -ge 6.0 }
    return $sinceLast -ge 8.0
}

function Get-WebState($browser) {
    $browser.Process.Refresh()
    if ($browser.Process.HasExited) { return 'Closed' }
    $h = $browser.Handle
    if (([CodexPreviewWindow]::GetWindowLong($h, -16) -band 0x00C00000) -ne 0) {
        [CodexPreviewWindow]::MakeBorderless($h)
    }
    [CodexPreviewWindow]::TrimToViewport($h)
    switch ($browser.Process.MainWindowTitle) {
        'CodexAnimationExit' { return 'Closed' }
        'CodexAnimationFinished' { return 'Finished' }
        'CodexAnimationPlaying' { return 'Playing' }
        'CodexAnimationAudioBlocked' { return 'AudioBlocked' }
        default { return 'Starting' }
    }
}

function Show-Transition([IntPtr]$overlay, [IntPtr]$appWindow) {
    if (-not [Eclipse.Desktop]::IsWindow($appWindow)) { return }
    $active = [Eclipse.Desktop]::GetForegroundWindow()
    if ($overlay -eq [IntPtr]::Zero -or -not [Eclipse.Desktop]::IsWindow($overlay)) {
        if ([Eclipse.Desktop]::IsShell($active) -or $active -eq $initialForeground) {
            [Eclipse.Desktop]::Focus($appWindow)
        }
        return
    }
    if ($active -ne $overlay -and $active -ne $appWindow) { return }
    [Eclipse.Desktop]::PlaceBehind($appWindow, $overlay)
    if ($null -ne $film) { $film.Fade() }
    $fade = [Diagnostics.Stopwatch]::StartNew()
    while ($fade.ElapsedMilliseconds -lt 850) {
        $active = [Eclipse.Desktop]::GetForegroundWindow()
        if ($active -ne $overlay -and $active -ne $appWindow) { return }
        $t = [Math]::Min(1.0, $fade.ElapsedMilliseconds / 850.0)
        $smooth = $t * $t * (3.0 - 2.0 * $t)
        if ($null -eq $film -and -not [Eclipse.Desktop]::Alpha($overlay, [byte][Math]::Round(255 * (1 - $smooth)))) { break }
        Start-Sleep -Milliseconds 16
    }
    $active = [Eclipse.Desktop]::GetForegroundWindow()
    if ($active -eq $overlay -or $active -eq $appWindow) {
        [Eclipse.Desktop]::Topmost($overlay,$false)
        [Eclipse.Desktop]::Focus($appWindow)
        Write-LaunchLog "Fade complete; elapsedMs=$($fade.ElapsedMilliseconds) foreground=$([Eclipse.Desktop]::GetForegroundWindow())"
    }
}

$ownsMutex = $false
$gaveUp = $false
$retrySignal = $null
$mutex = $null
$readyJob = $null
$film = $null
$web = $null
$target = [IntPtr]::Zero
$overlay = [IntPtr]::Zero
$attempts = 0
$limit = if ($Preview -and -not $PSBoundParameters.ContainsKey('TimeoutSeconds')) {
    [double]::PositiveInfinity
} else { [Math]::Max(1, $TimeoutSeconds) }

try {
    $mutexName = if ($Preview) { 'Local\CodexEclipsePreview' } else { 'Local\CodexEclipseLauncher' }
    $mutex = New-Object System.Threading.Mutex($false, $mutexName)
    try { $ownsMutex = $mutex.WaitOne(1800) } catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) {
        Write-LaunchLog 'A launch is already active'
        if (-not $Preview) {
            try {
                $retry = [Threading.EventWaitHandle]::OpenExisting('Local\CodexEclipseRetry')
                $null = $retry.Set()
                $retry.Dispose()
            } catch { }
        }
        return
    }
    Write-LaunchLog "Launch started; preview=$Preview"
    if ($Preview) {
        Initialize-WebPlayer
        $web = Start-EclipseWindow
        $clock = [Diagnostics.Stopwatch]::StartNew()
        while ($clock.Elapsed.TotalSeconds -lt $limit) {
            if ((Get-WebState $web) -eq 'Closed') { break }
            Start-Sleep -Milliseconds 120
        }
        return
    }

    $retrySignal = New-Object Threading.EventWaitHandle($false, [Threading.EventResetMode]::AutoReset, 'Local\CodexEclipseRetry')
    Initialize-EclipseHost
    $initialForeground = [Eclipse.Desktop]::GetForegroundWindow()
    $target = [Eclipse.Desktop]::FindTarget([IntPtr]::Zero)
    $screen = [Eclipse.Desktop]::Screen($target)
    $ratio = $screen.Width / [double]$screen.Height
    $standard = $ratio -le 1.88
    $cut = if ($standard) { 'Codex-Eclipse.mp4' } else { 'Codex-Eclipse-Wide.mp4' }
    $moviePath = Join-Path $PSScriptRoot $cut
    $codaPath = Join-Path $PSScriptRoot 'Codex-Eclipse-Coda.mp4'
    $useNative = $ratio -ge 1.68 -and $ratio -le 2.07 -and (Test-Path -LiteralPath $moviePath -PathType Leaf)
    if ($useNative) {
        $film = [Eclipse.Film]::new($screen,$moviePath,$codaPath,$standard)
        $film.Start()
        # Bring up the actual player before the app is allowed to change focus.
        $opening = [Diagnostics.Stopwatch]::StartNew()
        while ($film.Handle -eq [IntPtr]::Zero -and $film.State -eq 'Starting' -and $opening.ElapsedMilliseconds -lt 1200) {
            Start-Sleep -Milliseconds 20
        }
        $overlay = $film.Handle
        Write-LaunchLog "Native player; cut=$cut hwnd=$overlay display=$($screen.Width)x$($screen.Height)"
    }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $mediaStart = 0
    $lastPosition = -1
    $lastProgress = 0
    $lastState = ''
    $lastAttempt = -100
    $activation = $null
    $observed = [IntPtr]::Zero
    $visibleSince = $null
    $lastMaximize = -10
    $finishedAt = $null
    $topmost = $true
    $hadFocus = $false
    $lastFocus = ''
    $tailLogged = $false
    $webAttempted = $false
    do {
        $now = $clock.Elapsed.TotalSeconds
        $clickedAgain = $retrySignal.WaitOne(0)
        if ($null -ne $activation -and $null -ne $activation.Result) {
            Write-LaunchLog "Activation reply $($activation.Result)"
            $activation = $null
        }
        $target = [Eclipse.Desktop]::FindTarget($target)
        $found = $target -ne [IntPtr]::Zero
        if ($target -ne $observed) {
            $observed = $target
            $visibleSince = $null
            $lastMaximize = -10
            if ($null -ne $readyJob) { Remove-Job -Job $readyJob -Force -ErrorAction SilentlyContinue; $readyJob = $null }
            if ($found) {
                Write-LaunchLog "Codex window found; hwnd=$target pid=$([Eclipse.Desktop]::Owner($target))"
            } else { Write-LaunchLog 'Codex window disappeared; resuming detection' }
        }
        if ($clickedAgain -and -not $found -and $attempts -ge 3) { $attempts = 0 }
        if (Test-ActivationDue $found $attempts ($now-$lastAttempt)) {
            $attempts++
            $lastAttempt = $now
            if ($attempts -eq 3) {
                Write-LaunchLog "No Codex window; activation $attempts via AppsFolder"
                Open-Codex
            } else {
                Write-LaunchLog "No Codex window; activation $attempts via Windows"
                try { $activation = [Eclipse.Activation]::Start() }
                catch { Write-LaunchLog 'Direct activation unavailable; using AppsFolder'; Open-Codex }
            }
        }

        if ($null -ne $film) {
            $overlay = $film.Handle
            $state = $film.State
            if ($film.TailPlaying -and -not $tailLogged) { Write-LaunchLog 'Looping finale playing'; $tailLogged = $true }
            if ($film.PositionMs -ne $lastPosition) { $lastPosition=$film.PositionMs; $lastProgress=$now }
            if ($state -eq 'Failed' -or ($state -eq 'Starting' -and $now -gt 5) -or
                ($state -eq 'Playing' -and ($now - $lastProgress) -gt 3)) {
                Write-LaunchLog "Native playback unavailable; state=$state position=$lastPosition error=$($film.Error)"
                $film.Stop()
                $film = $null
                $overlay = [IntPtr]::Zero
            }
        }
        if ($null -eq $film -and -not $webAttempted) {
            $webAttempted = $true
            try {
                Initialize-WebPlayer
                $web = Start-EclipseWindow
                $overlay = $web.Handle
                [Eclipse.Desktop]::Topmost($overlay,$true)
                $topmost = $true
                $mediaStart = $clock.Elapsed.TotalSeconds
            } catch { Write-LaunchLog "Web playback unavailable: $($_.Exception.Message)" }
        }
        if ($null -eq $film) {
            $state = if ($null -ne $web) { Get-WebState $web } else { 'Closed' }
        }
        if ($state -ne $lastState) {
            $lastState = $state
            $info = if ($null -ne $film) { "$($film.Info) positionMs=$lastPosition" } else { 'Edge' }
            Write-LaunchLog "Playback $state $info"
        }
        if ($state -eq 'Closed') { $overlay = [IntPtr]::Zero }
        $foreground = [Eclipse.Desktop]::GetForegroundWindow()
        $inLaunch = ($overlay -ne [IntPtr]::Zero -and $foreground -eq $overlay) -or ($found -and $foreground -eq $target)
        if ($inLaunch) { $hadFocus = $true }
        if ($overlay -ne [IntPtr]::Zero) {
            # A transient foreground change never aborts playback. Yield the
            # topmost band to other applications until the user returns.
            $initial = -not $hadFocus -and $now -lt 1.5 -and ($foreground -eq $initialForeground -or [Eclipse.Desktop]::IsShell($foreground))
            if ($initial -or $clickedAgain -or ($found -and $foreground -eq $target)) {
                [Eclipse.Desktop]::Focus($overlay)
                $inLaunch = $true
            }
            $focus = if ($foreground -eq $overlay) { 'player' } elseif ($found -and $foreground -eq $target) { 'app' } else { 'other' }
            if ($focus -ne $lastFocus) {
                Write-LaunchLog "Foreground $focus; playerVisible=$([Eclipse.Desktop]::IsWindowVisible($overlay))"
                $lastFocus = $focus
            }
            if ($inLaunch -ne $topmost) {
                [Eclipse.Desktop]::Topmost($overlay,$inLaunch)
                $topmost = $inLaunch
            }
        }
        $ready = $false
        if ($found) {
            $minimized = [Eclipse.Desktop]::IsIconic($target)
            if (($inLaunch -or $clickedAgain) -and -not [Eclipse.Desktop]::IsZoomed($target) -and ($now - $lastMaximize) -gt 1) {
                [Eclipse.Desktop]::Maximize($target)
                $lastMaximize = $now
            }
            if ($minimized -or [Eclipse.Desktop]::IsHungAppWindow($target)) {
                $visibleSince = $null
            } else {
                if ($null -eq $visibleSince) {
                    $visibleSince = $now
                    if ($null -eq $readyJob) {
                        try { $readyJob = Start-ReadinessCheck $target } catch { Write-LaunchLog 'Accessibility probe unavailable' }
                    }
                }
                $ready = $now - $visibleSince -ge 4.0
                if (-not $ready -and $null -ne $readyJob -and $readyJob.State -eq 'Completed') {
                    $ready = (Receive-Job -Job $readyJob -Keep | Select-Object -Last 1) -eq $true
                }
            }
        }
        $playbackStalled = ($now - $mediaStart) -ge 27
        if ($null -eq $finishedAt -and ($state -in @('Finished','Closed') -or $playbackStalled)) { $finishedAt = $now }
        if ($null -ne $finishedAt) {
            if ($ready -and ($state -ne 'Finished' -or $null -eq $film -or $film.TailPlaying -or ($now-$finishedAt) -gt 0.35)) {
                Write-LaunchLog "Transition to Codex; hwnd=$target elapsed=$([Math]::Round($now,2))s"
                Show-Transition $overlay $target
                break
            }
            if ($now -ge 32 -and ($now-$finishedAt) -ge 3) {
                $gaveUp = $true
                Write-LaunchLog "No ready Codex window after $attempts requests; visible=$found"
                break
            }
        }
        Start-Sleep -Milliseconds 100
    } while ($clock.Elapsed.TotalSeconds -lt $limit)
} catch {
    Write-LaunchLog "Launcher error at line $($_.InvocationInfo.ScriptLineNumber): $($_.Exception.Message)"
    if (-not $Preview) {
        if ($target -eq [IntPtr]::Zero) { Open-Codex }
    } else {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show($_.Exception.Message, 'Codex 白龙·星蚀 预览') | Out-Null
    }
} finally {
    if ($null -ne $film) { $film.Stop() }
    if ($null -ne $web -and -not $web.Process.HasExited) {
        try { $null = $web.Process.CloseMainWindow(); $null = $web.Process.WaitForExit(1200) } catch { }
    }
    if ($null -ne $readyJob) { Remove-Job -Job $readyJob -Force -ErrorAction SilentlyContinue }
    if ($null -ne $retrySignal) { $retrySignal.Dispose() }
    if ($ownsMutex) {
        Write-LaunchLog 'Launch complete'
        $mutex.ReleaseMutex()
    }
    if ($null -ne $mutex) { $mutex.Dispose() }
}
if ($gaveUp) {
    [System.Windows.MessageBox]::Show('Codex 暂时没有可用窗口，请检查 Microsoft Store 版应用是否正常。启动日志已保存在本机。', 'Codex 白龙·星蚀') | Out-Null
}
