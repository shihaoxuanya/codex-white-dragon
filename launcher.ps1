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
        Add-Content -LiteralPath $logPath -Value ((Get-Date).ToString('yyyy-MM-dd HH:mm:ss.fff') + ' ' + $message) -Encoding UTF8
    } catch { }
}

function Open-Codex {
    Start-Process -FilePath 'explorer.exe' -ArgumentList "shell:AppsFolder\$appId" | Out-Null
}
function Start-EclipseWindow([string[]]$options) {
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
        $until = [DateTime]::UtcNow.AddSeconds(10)
        do {
            $process.Refresh()
            if ($process.HasExited) { break }
            $handle = $process.MainWindowHandle
            if ($null -ne $handle -and $handle -ne [IntPtr]::Zero -and -not $process.HasExited) {
                Write-LaunchLog "Animation window acquired; profileSlot=$slot pid=$($process.Id)"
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
function Get-AnimationTitle {
    $text = New-Object System.Text.StringBuilder 256
    $null = [CodexStartupWindow]::GetWindowText($overlayHandle, $text, $text.Capacity)
    return $text.ToString()
}
function Test-LaunchForeground {
    # Hiding the overlay can temporarily activate the desktop. A mouse move
    # there is not an Alt+Tab. Still yield to a different foreground app.
    $active = [CodexStartupWindow]::GetForegroundWindow()
    if ($active -eq [IntPtr]::Zero -or $active -eq $overlayHandle -or $active -eq $launchWindow -or
        [CodexStartupWindow]::IsDesktop($active)) { return $true }
    $activePid = [uint32]0
    $null = [CodexStartupWindow]::GetWindowThreadProcessId($active, [ref]$activePid)
    if ($target -and $activePid -eq $target.Id) { return $true }
    $activeProcess = Get-Process -Id $activePid -ErrorAction SilentlyContinue
    return ($activeProcess.ProcessName -in @('ChatGPT','Codex') -and $activeProcess.Path -like '*\WindowsApps\OpenAI.Codex_*')
}
function Find-CodexTarget([IntPtr]$preferredHandle, [switch]$IncludeMinimized) {
    # Keep the selected window while the overlay has focus; when a Codex
    # window is in the foreground, prefer its process over other open windows.
    $candidates = @(Get-Process -Name ChatGPT,Codex -ErrorAction SilentlyContinue | Where-Object {
        $null -ne $_.MainWindowHandle -and $_.MainWindowHandle -ne [IntPtr]::Zero -and $_.Path -like '*\WindowsApps\OpenAI.Codex_*' -and
        [CodexStartupWindow]::IsWindowVisible($_.MainWindowHandle) -and ($IncludeMinimized -or -not [CodexStartupWindow]::IsIconic($_.MainWindowHandle))
    })
    if ($candidates.Count -eq 0) { return $null }
    $foregroundPid = [uint32]0
    $null = [CodexStartupWindow]::GetWindowThreadProcessId([CodexStartupWindow]::GetForegroundWindow(), [ref]$foregroundPid)
    $selected = $candidates | Where-Object { $_.Id -eq $foregroundPid } | Select-Object -First 1
    if (-not $selected -and $preferredHandle -ne [IntPtr]::Zero) {
        $selected = $candidates | Where-Object { $_.MainWindowHandle -eq $preferredHandle } | Select-Object -First 1
    }
    if (-not $selected) { $selected = $candidates | Select-Object -First 1 }
    return $selected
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

$ownsMutex = $false
$mutex = $null
$codexRequested = $false
$edge = $null
$overlayHandle = [IntPtr]::Zero
$readyJob = $null
$readyWindowHandle = [IntPtr]::Zero
$target = $null
try {
    # Let a new launch follow a just-finished fade while Edge releases the
    # profile. An intentionally open preview must never block a real launch.
    $mutexName = if ($Preview) { 'Local\CodexEclipsePreview' } else { 'Local\CodexEclipseLauncher' }
    $mutex = New-Object System.Threading.Mutex($false, $mutexName)
    try { $ownsMutex = $mutex.WaitOne(1800) } catch [System.Threading.AbandonedMutexException] { $ownsMutex = $true }
    if (-not $ownsMutex) { Write-LaunchLog 'Another launch is already running'; return }
    Write-LaunchLog "Launch started; preview=$Preview"

    foreach ($file in @($animationPath, (Join-Path $PSScriptRoot 'cinema.js'))) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "动画文件缺失，请完整解压后重新打开。$file"
        }
    }
    if (-not (Test-Path -LiteralPath $edgePath -PathType Leaf)) {
        throw "找不到 Microsoft Edge。$edgePath"
    }
    $uri = ([System.Uri]$animationPath).AbsoluteUri + '?launcher=1'
    if ($Preview) { $uri += '&preview=1' } else { $uri += '&wait=1' }
    $arguments = @(
        "--app=`"$uri`"",
        '--disable-background-mode',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-features=CalculateNativeWinOcclusion',
        '--autoplay-policy=no-user-gesture-required',
        '--no-first-run',
        '--no-default-browser-check'
    )
    if (-not $Preview) { $arguments += @('--window-position=-32000,-32000', '--start-minimized') } else { $arguments += '--start-fullscreen' }
    if (-not $Preview) {
        Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CodexStartupWindow {
    static bool surfaceHeld;
    [StructLayout(LayoutKind.Sequential)] public struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
    [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
    [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr window, uint key, byte alpha, uint flags);
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X, Y; }
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern IntPtr MonitorFromPoint(Point point, uint flags);
    static Rect lastMonitor; static bool haveMonitor;
    public static bool MonitorBounds(IntPtr window, out Rect bounds) {
        var info = new MonitorInfo(); info.Size = Marshal.SizeOf(typeof(MonitorInfo));
        if (window != IntPtr.Zero && IsWindow(window) && GetMonitorInfo(MonitorFromWindow(window, 2), ref info)) {
            lastMonitor = info.Monitor; haveMonitor = true;
        }
        if (!haveMonitor) {
            Point cursor;
            if (GetCursorPos(out cursor) && GetMonitorInfo(MonitorFromPoint(cursor, 2), ref info)) {
                lastMonitor = info.Monitor; haveMonitor = true;
            }
        }
        bounds = lastMonitor; return haveMonitor;
    }
    public static bool SetOpacity(IntPtr window, byte alpha) {
        int ex = GetWindowLong(window, -20);
        if ((ex & 0x80000) == 0) SetWindowLong(window, -20, ex | 0x80000);
        return SetLayeredWindowAttributes(window, 0, alpha, 2);
    }
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumChildProc callback, IntPtr param);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr window, System.Text.StringBuilder name, int size);
    [DllImport("user32.dll")] public static extern int SetWindowRgn(IntPtr window, IntPtr region, bool redraw);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
    [DllImport("dwmapi.dll")] public static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    public delegate bool EnumChildProc(IntPtr window, IntPtr param);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] public static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, System.Text.StringBuilder text, int size);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", EntryPoint="GetWindowLongW")] public static extern int GetWindowLong(IntPtr window, int index);
    [DllImport("user32.dll", EntryPoint="SetWindowLongW")] public static extern int SetWindowLong(IntPtr window, int index, int value);
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Rect rect, int size);
    public static bool IsDesktop(IntPtr window) {
        var name = new System.Text.StringBuilder(64);
        GetClassName(window, name, name.Capacity);
        string cls = name.ToString();
        return cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd";
    }
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    public static void FocusAnimation(IntPtr window, uint foregroundThread) {
        uint current = GetCurrentThreadId();
        bool attached = current != foregroundThread && AttachThreadInput(current, foregroundThread, true);
        try { SetForegroundWindow(window); }
        finally { if (attached) AttachThreadInput(current, foregroundThread, false); }
    }
    public static void MakeBorderless(IntPtr window) {
        const int frame = 0x00C00000 | 0x00040000 | 0x00080000 | 0x00020000 | 0x00010000;
        SetWindowLong(window, -16, GetWindowLong(window, -16) & ~frame);
        int noCorners = 1;
        DwmSetWindowAttribute(window, 33, ref noCorners, sizeof(int));
    }
    public static bool HasFrame(IntPtr window) {
        return (GetWindowLong(window, -16) & 0x00C00000) != 0;
    }
    public static bool PrimeViewport(IntPtr overlay) {
        // Keep the window far outside the desktop while Chromium creates
        // its rendering child; showing it hidden prevents that child existing.
        IntPtr empty = CreateRectRgn(0, 0, 0, 0);
        if (empty == IntPtr.Zero) return false;
        if (SetWindowRgn(overlay, empty, true) == 0) { DeleteObject(empty); return false; }
        surfaceHeld = true;
        if (!SetWindowPos(overlay, IntPtr.Zero, -32000, -32000, 0, 0, 0x35)) return false;
        ShowWindow(overlay, 4);
        return SetWindowPos(overlay, IntPtr.Zero, -32000, -32000, 0, 0, 0x15);
    }
    public static IntPtr Viewport(IntPtr overlay) {
        IntPtr found = IntPtr.Zero;
        EnumChildWindows(overlay, delegate(IntPtr child, IntPtr param) {
            var name = new System.Text.StringBuilder(128);
            GetClassName(child, name, name.Capacity);
            if (name.ToString() == "Chrome_RenderWidgetHostHWND") { found = child; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
    public static bool ReleaseViewport(IntPtr overlay) {
        Rect outer, view;
        IntPtr child = Viewport(overlay);
        if (child == IntPtr.Zero || !GetWindowRect(overlay, out outer) || !GetWindowRect(child, out view)) return false;
        IntPtr region = CreateRectRgn(view.Left-outer.Left, view.Top-outer.Top, view.Right-outer.Left, view.Bottom-outer.Top);
        if (region == IntPtr.Zero) return false;
        if (SetWindowRgn(overlay, region, true) == 0) { DeleteObject(region); return false; }
        surfaceHeld = false;
        return true;
    }
    public static bool Near(Rect a, Rect b) {
        // Fractional display scaling can round a one-pixel resize in either
        // direction. The two-pixel bleed still covers the target's border.
        return Math.Abs(a.Left-b.Left) <= 1 && Math.Abs(a.Top-b.Top) <= 1 &&
            Math.Abs(a.Right-b.Right) <= 1 && Math.Abs(a.Bottom-b.Bottom) <= 1;
    }
    public static bool Align(IntPtr overlay, IntPtr target, bool frameChanged, bool topmost) {
        Rect bounds, current, viewport;
        if (!MonitorBounds(target, out bounds)) return false;
        int width = bounds.Right - bounds.Left, height = bounds.Bottom - bounds.Top;
        if (width < 100 || height < 100) return false;
        IntPtr child = Viewport(overlay);
        if (child == IntPtr.Zero || !GetWindowRect(overlay, out current) || !GetWindowRect(child, out viewport)) return false;
        if (!frameChanged && Near(viewport, bounds)) return true;
        int x = current.Left + bounds.Left - viewport.Left;
        int y = current.Top + bounds.Top - viewport.Top;
        int newWidth = (current.Right - current.Left) + width - (viewport.Right - viewport.Left);
        int newHeight = (current.Bottom - current.Top) + height - (viewport.Bottom - viewport.Top);
        if (newWidth < 100 || newHeight < 100) return false;
        // Clip before moving on screen so Edge's chrome is never exposed.
        int clipX = bounds.Left - x, clipY = bounds.Top - y;
        if (!surfaceHeld) {
            IntPtr region = CreateRectRgn(clipX, clipY, clipX + width, clipY + height);
            if (region == IntPtr.Zero) return false;
            if (SetWindowRgn(overlay, region, true) == 0) { DeleteObject(region); return false; }
        }
        // Allow the outer Edge window to exceed Windows' maximum tracking
        // size: its frame can make a full-screen viewport taller than that limit.
        // Without SWP_NOSENDCHANGING Windows clamps the viewport short.
        return SetWindowPos(overlay, new IntPtr(topmost ? -1 : -2), x, y, newWidth, newHeight, 0x610u | (frameChanged ? 0x20u : 0u));
    }
    public static bool Matches(IntPtr overlay, IntPtr target) {
        Rect a, b;
        IntPtr child = Viewport(overlay);
        if (child == IntPtr.Zero || !GetWindowRect(child, out a) ||
            !MonitorBounds(target, out b)) return false;
        return Near(a, b);
    }
    public static void SetTopmost(IntPtr window, bool topmost) {
        SetWindowPos(window, new IntPtr(topmost ? -1 : -2), 0, 0, 0, 0, 0x213);
    }
}
'@
        try { $null = [CodexStartupWindow]::SetProcessDpiAwarenessContext([IntPtr](-4)) } catch { }
        try { $null = [CodexStartupWindow]::SetThreadDpiAwarenessContext([IntPtr](-4)) } catch { }
        $launchWindow = [CodexStartupWindow]::GetForegroundWindow()
        $screen = New-Object CodexStartupWindow+Rect
        if (-not [CodexStartupWindow]::MonitorBounds([IntPtr]::Zero, [ref]$screen)) { throw 'Cannot locate launch monitor.' }
        $window = Start-EclipseWindow $arguments
        $edge = $window.Process
        $overlayHandle = $window.Handle
        if (-not [CodexStartupWindow]::IsWindow($overlayHandle)) { throw 'Animation window closed before setup.' }
        $null = [CodexStartupWindow]::ShowWindow($overlayHandle, 0)
        if ([CodexStartupWindow]::IsWindowVisible($overlayHandle)) { throw 'Animation window could not be hidden.' }

        Open-Codex
        $codexRequested = $true
        Write-LaunchLog 'Codex requested; preparing animation independently'
        $until = [DateTime]::UtcNow.AddSeconds(15)
        do {
            if ($edge.HasExited -or -not [CodexStartupWindow]::IsWindow($overlayHandle)) { throw 'Animation window closed during load.' }
            $title = Get-AnimationTitle
            if ($title -eq 'CodexAnimationReady') { break }
            if ($title -eq 'CodexAnimationFinished') { throw 'Animation assets failed to load.' }
            Start-Sleep -Milliseconds 60
        } while ([DateTime]::UtcNow -lt $until)
        if ($title -ne 'CodexAnimationReady') { throw 'Animation page did not become ready.' }

        # Use the launch monitor immediately if Codex is still starting, in
        # the tray or minimized. Reacquire the real window throughout playback.
        $target = Find-CodexTarget ([IntPtr]::Zero)
        $anchor = if ($target) { $target.MainWindowHandle } else { [IntPtr]::Zero }
        if (-not (Test-LaunchForeground)) { Write-LaunchLog 'Yielding to another application before setup'; return }
        [CodexStartupWindow]::MakeBorderless($overlayHandle)
        if (-not [CodexStartupWindow]::SetOpacity($overlayHandle, 0)) { throw 'Cannot hide animation during preparation.' }
        if (-not [CodexStartupWindow]::PrimeViewport($overlayHandle)) { throw 'Cannot prepare the animation surface.' }
        $until = [DateTime]::UtcNow.AddSeconds(12)
        $stable = 0
        $aligned = $false
        do {
            if ($edge.HasExited -or -not [CodexStartupWindow]::IsWindow($overlayHandle)) { throw 'Animation window closed during setup.' }
            if ($aligned -and [CodexStartupWindow]::Matches($overlayHandle, $anchor)) {
                $stable++
            } else {
                $stable = 0
                $aligned = [CodexStartupWindow]::Align($overlayHandle, $anchor, -not $aligned, $true)
            }
            $title = Get-AnimationTitle
            if ($stable -ge 3 -and $title -eq 'CodexAnimationPrepared') { break }
            Start-Sleep -Milliseconds 65
        } while ([DateTime]::UtcNow -lt $until)
        if ($stable -lt 3 -or $title -ne 'CodexAnimationPrepared') { throw "Animation did not settle; stable=$stable title=$title" }
        if (-not (Test-LaunchForeground)) { Write-LaunchLog 'Yielding to another application before reveal'; return }
        if (-not [CodexStartupWindow]::ReleaseViewport($overlayHandle)) { throw 'Cannot expose the animation viewport.' }

        # Only the final show starts the film and its soundtrack.
        $null = [CodexStartupWindow]::ShowWindow($overlayHandle, 0)
        $until = [DateTime]::UtcNow.AddSeconds(3)
        do {
            Start-Sleep -Milliseconds 35
            $title = Get-AnimationTitle
        } while ($title -ne 'CodexAnimationArmed' -and [DateTime]::UtcNow -lt $until)
        if ($title -ne 'CodexAnimationArmed') { throw 'Animation did not acknowledge reveal.' }
        if (-not (Test-LaunchForeground)) { Write-LaunchLog 'Yielding to another application at reveal'; return }
        if (-not [CodexStartupWindow]::SetOpacity($overlayHandle, 255)) { throw 'Cannot reveal animation.' }
        $null = [CodexStartupWindow]::ShowWindow($overlayHandle, 8)
        $focusPid = [uint32]0
        $focusThread = [CodexStartupWindow]::GetWindowThreadProcessId([CodexStartupWindow]::GetForegroundWindow(), [ref]$focusPid)
        [CodexStartupWindow]::FocusAnimation($overlayHandle, $focusThread)
        Write-LaunchLog "Animation revealed; targetFound=$([bool]$target)"
    } else {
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
        $window = Start-EclipseWindow $arguments
        $edge = $window.Process
        $overlayHandle = $window.Handle
        [CodexPreviewWindow]::MakeBorderless($overlayHandle)
    }
    # An interactive preview remains open until Esc or window close.
    $deadline = if ($Preview -and -not $PSBoundParameters.ContainsKey('TimeoutSeconds')) {
        [DateTime]::MaxValue
    } else { [DateTime]::UtcNow.AddSeconds([Math]::Max(1, $TimeoutSeconds)) }
    $borderless = -not $Preview
    $wasTopmost = $true
    $finishedAt = $null
    $revealedAt = [DateTime]::UtcNow
    $previousTitle = ''
    $restorePending = $true
    $targetSince = $null
    do {
        $edge.Refresh()
        if ($edge.HasExited) { break }
        if (-not $Preview) {
            if (-not [CodexStartupWindow]::IsWindow($overlayHandle)) { break }
            try {
                $title = Get-AnimationTitle
                if ($title -ne $previousTitle -and $title -in @('CodexAnimationPlaying','CodexAnimationAudioBlocked','CodexAnimationFinished')) {
                    Write-LaunchLog $title
                    $previousTitle = $title
                }
                if ($title -eq 'CodexAnimationFinished' -and $null -eq $finishedAt) { $finishedAt = [DateTime]::UtcNow }
                $foregroundProcessId = [uint32]0
                $foreground = [CodexStartupWindow]::GetForegroundWindow()
                $foregroundThread = [CodexStartupWindow]::GetWindowThreadProcessId($foreground, [ref]$foregroundProcessId)
                $target = Find-CodexTarget $readyWindowHandle
                if ($restorePending -and -not $target -and $foreground -eq $overlayHandle) {
                    $minimized = Find-CodexTarget $readyWindowHandle -IncludeMinimized
                    if ($minimized -and [CodexStartupWindow]::IsIconic($minimized.MainWindowHandle)) {
                        $null = [CodexStartupWindow]::ShowWindowAsync($minimized.MainWindowHandle, 3)
                        $restorePending = $false
                        Write-LaunchLog 'Restoring minimized Codex window'
                    }
                }
                $shouldBeTopmost = $foreground -eq $overlayHandle -or ($target -and $foregroundProcessId -eq $target.Id)
                if ($shouldBeTopmost -ne $wasTopmost) {
                    [CodexStartupWindow]::SetTopmost($overlayHandle, $shouldBeTopmost)
                    $wasTopmost = $shouldBeTopmost
                }
                if ($target) {
                    $restorePending = $false
                    if ($null -eq $targetSince) { $targetSince = [DateTime]::UtcNow }
                    if ($target.MainWindowHandle -ne $readyWindowHandle) {
                        if ($null -ne $readyJob) { Remove-Job -Job $readyJob -Force -ErrorAction SilentlyContinue; $readyJob = $null }
                        $readyWindowHandle = $target.MainWindowHandle
                        $targetSince = [DateTime]::UtcNow
                        try { $readyJob = Start-ReadinessCheck $readyWindowHandle } catch { Write-LaunchLog 'Accessibility probe unavailable' }
                    }
                    if ($shouldBeTopmost -and -not [CodexStartupWindow]::IsZoomed($target.MainWindowHandle)) {
                        $null = [CodexStartupWindow]::ShowWindowAsync($target.MainWindowHandle, 3)
                    }
                    if ([CodexStartupWindow]::HasFrame($overlayHandle)) { $borderless = $false }
                    if (-not $borderless) { [CodexStartupWindow]::MakeBorderless($overlayHandle) }
                    if ([CodexStartupWindow]::Align($overlayHandle, $target.MainWindowHandle, -not $borderless, $shouldBeTopmost)) { $borderless = $true }
                    if ($foregroundProcessId -eq $target.Id) { [CodexStartupWindow]::FocusAnimation($overlayHandle, $foregroundThread) }
                } else { $targetSince = $null }
                $ready = $false
                if ($null -ne $finishedAt -and $null -ne $readyJob -and $readyJob.State -eq 'Completed' -and $target -and $target.MainWindowHandle -eq $readyWindowHandle) {
                    $ready = (Receive-Job -Job $readyJob -Keep | Select-Object -Last 1) -eq $true
                }
                # A visible, responsive app may have no accessible editor (for
                # example on the sign-in screen). Avoid an unnecessary 15s tail.
                $windowReady = $target -and $null -ne $targetSince -and [DateTime]::UtcNow -ge $targetSince.AddSeconds(4)
                $playbackStalled = $null -eq $finishedAt -and [DateTime]::UtcNow -ge $revealedAt.AddSeconds(27)
                $waitingExpired = $null -ne $finishedAt -and [DateTime]::UtcNow -ge $finishedAt.AddSeconds(15)
                if ($playbackStalled -or $waitingExpired -or ($null -ne $finishedAt -and ($ready -or $windowReady) -and $target -and $target.Responding)) {
                    Write-LaunchLog "Transition: ready=$ready windowReady=$windowReady stalled=$playbackStalled waitExpired=$waitingExpired"
                    # Bring Codex forward only when the user is still in
                    # this launch flow, never after switching to another app.
                    if ($target -and ($foreground -eq $overlayHandle -or $foregroundProcessId -eq $target.Id)) {
                        # Fade the whole overlay while Codex remains underneath.
                        # Stop immediately if the user switches applications.
                        $fadeClock = [System.Diagnostics.Stopwatch]::StartNew()
                        while ($fadeClock.ElapsedMilliseconds -lt 850) {
                            $active = [CodexStartupWindow]::GetForegroundWindow()
                            if ($active -ne $overlayHandle -and $active -ne $target.MainWindowHandle) { break }
                            $t = [Math]::Min(1.0, $fadeClock.ElapsedMilliseconds / 850.0)
                            $smooth = $t * $t * (3.0 - 2.0 * $t)
                            if (-not [CodexStartupWindow]::SetOpacity($overlayHandle, [byte][Math]::Round(255 * (1 - $smooth)))) { break }
                            Start-Sleep -Milliseconds 16
                        }
                        $active = [CodexStartupWindow]::GetForegroundWindow()
                        if ($active -eq $overlayHandle -or $active -eq $target.MainWindowHandle) {
                            $null = [CodexStartupWindow]::SetOpacity($overlayHandle, 0)
                            [CodexStartupWindow]::SetTopmost($overlayHandle, $false)
                            [CodexStartupWindow]::FocusAnimation($target.MainWindowHandle, $foregroundThread)
                        }
                    }
                    break
                }
            } catch {
                Write-LaunchLog "Window coordination failed at line $($_.InvocationInfo.ScriptLineNumber): $($_.Exception.Message)"
                break
            }
        } else {
            if ($null -eq $edge.MainWindowHandle -or $edge.MainWindowHandle -eq [IntPtr]::Zero) { break }
            # Escape can request a graceful close even if Edge denied window.close().
            if ($edge.MainWindowTitle -eq 'CodexAnimationExit') { break }
            if (([CodexPreviewWindow]::GetWindowLong($edge.MainWindowHandle, -16) -band 0x00C00000) -ne 0) {
                [CodexPreviewWindow]::MakeBorderless($edge.MainWindowHandle)
            }
            [CodexPreviewWindow]::TrimToViewport($edge.MainWindowHandle)
        }
        Start-Sleep -Milliseconds 150
    } while ([DateTime]::UtcNow -lt $deadline)
} catch {
    Write-LaunchLog "Launcher error at line $($_.InvocationInfo.ScriptLineNumber): $($_.Exception.Message)"
    if (-not $Preview -and -not $codexRequested) {
        # A broken animation should not prevent the real app from opening.
        Open-Codex
    } elseif ($Preview) {
        Add-Type -AssemblyName PresentationFramework
        [System.Windows.MessageBox]::Show($_.Exception.Message, 'Codex 白龙·星蚀 预览') | Out-Null
    }
} finally {
    # A hidden Chromium window is not Process.MainWindowHandle. Close our
    # captured HWND directly and allow it to release its dedicated profile.
    try {
        if ($null -ne $edge -and -not $edge.HasExited) {
            if ($Preview) { $null = $edge.CloseMainWindow() }
            elseif ([CodexStartupWindow]::IsWindow($overlayHandle)) {
                $ownerId = [uint32]0
                $null = [CodexStartupWindow]::GetWindowThreadProcessId($overlayHandle, [ref]$ownerId)
                if ($ownerId -eq $edge.Id) {
                    $null = [CodexStartupWindow]::PostMessage($overlayHandle, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)
                }
            }
            if (-not $edge.WaitForExit(1400)) { Write-LaunchLog 'Animation process still exiting; its profile will be skipped while busy' }
        }
    } catch { Write-LaunchLog 'Window cleanup interrupted' }
    if ($null -ne $readyJob) { Remove-Job -Job $readyJob -Force -ErrorAction SilentlyContinue }
    if ($ownsMutex) {
        Write-LaunchLog 'Launch complete'
        $mutex.ReleaseMutex()
    }
    if ($null -ne $mutex) { $mutex.Dispose() }
}
