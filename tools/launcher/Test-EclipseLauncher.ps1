param(
    [string]$Root = (Join-Path $PSScriptRoot '..\..'),
    [switch]$CheckPackage
)
# Compile the helpers and run only the pure retry decision, without opening an app or installing files.
$ErrorActionPreference = 'Stop'
$Root = (Resolve-Path -LiteralPath $Root).Path
function Assert-Launcher([bool]$ok, [string]$message) {
    if (-not $ok) { throw $message }
}
foreach ($name in 'install.ps1', 'launcher.ps1') {
    $path = Join-Path $Root $name
    $bytes = [IO.File]::ReadAllBytes($path)
    Assert-Launcher (($bytes[0..2] -join ',') -eq '239,187,191') "$name needs UTF-8 BOM for Windows PowerShell."
    $tokens = $null
    $errors = $null
    $ast = [Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors)
    Assert-Launcher ($errors.Count -eq 0) ($errors -join [Environment]::NewLine)
    if ($name -eq 'install.ps1') {
        $install = $ast.Extent.Text
        $assignment = $ast.Find({
            param($node)
            $node -is [Management.Automation.Language.AssignmentStatementAst] -and $node.Left.Extent.Text -eq '$payload'
        }, $true)
        $files = @($assignment.Right.FindAll({
            param($node)
            $node -is [Management.Automation.Language.StringConstantExpressionAst]
        }, $true) | ForEach-Object { $_.Value })
    } else {
        $launcher = $ast.Extent.Text
        $definitions = @($tokens | Where-Object { $_.Kind -eq 'HereStringLiteral' })
        Assert-Launcher ($definitions.Count -eq 1) 'Expected embedded Edge window helper.'
        $decision = $ast.Find({
            param($n)
            $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-ActivationDue'
        }, $true)
        Assert-Launcher ($null -ne $decision) 'Missing window retry decision.'
        . ([ScriptBlock]::Create($decision.Extent.Text))
        Add-Type -AssemblyName WindowsBase,PresentationCore,PresentationFramework
        $refs = @('System.dll','System.Core.dll','System.Xaml.dll',[Windows.Window].Assembly.Location,
                  [Windows.Media.MediaPlayer].Assembly.Location,[Windows.Threading.Dispatcher].Assembly.Location)
        Add-Type -Path (Join-Path $Root 'EclipseHost.cs') -ReferencedAssemblies $refs
        foreach ($def in $definitions) {
            Add-Type -TypeDefinition $def.Value
        }
    }
}
foreach ($name in 'Install-Codex.vbs', 'Start-Codex-Animation.vbs', 'Preview-Animation.vbs') {
    $path = Join-Path $Root $name
    $bytes = [IO.File]::ReadAllBytes($path)
    Assert-Launcher (($bytes[0..1] -join ',') -eq '255,254') "$name needs UTF-16LE BOM."
    $script = [IO.File]::ReadAllText($path)
    $target = if ($name -eq 'Install-Codex.vbs') { 'install.ps1' } else { 'launcher.ps1' }
    Assert-Launcher ($script.Contains('"' + $target + '"')) "$name points to the wrong script."
    Assert-Launcher ($script.Contains('" -Preview"') -eq ($name -eq 'Preview-Animation.vbs')) "Unexpected preview flag in $name."
    Assert-Launcher ($script.Contains('shell.Run command, 0, False')) "Unexpected launcher style in $name."
}
foreach ($expected in 'animation.html','cinema.js','score.wav','launcher.ps1','EclipseHost.cs','Start-Codex-Animation.vbs','Preview-Animation.vbs','white-dragon-icon.ico') {
    Assert-Launcher ($files -contains $expected) "Missing from payload: $expected"
}
Assert-Launcher ($install.Contains('Copy-Item -LiteralPath $art -Destination $version -Recurse')) 'Missing art folder copy.'
Assert-Launcher ($install.Contains("'Codex-Eclipse.mp4'") -and $install.Contains("'Codex-Eclipse-Wide.mp4'") -and $install.Contains("'Codex-Eclipse-Coda.mp4'") -and $install.Contains('if (Test-Path -LiteralPath $film -PathType Leaf)') -and $install.Contains('Copy-Item -LiteralPath $film -Destination $version')) 'Missing optional video copy.'
Assert-Launcher ($install.Contains("'.codex-eclipse-install'") -and $install.Contains("'CodexEclipse'")) 'Installer ownership mismatch.'
foreach ($flag in '?launcher=1','&preview=1','&wait=1','CodexAnimationPlaying','CodexAnimationAudioBlocked','CodexAnimationFinished','CodexAnimationExit') {
    Assert-Launcher ($launcher.Contains($flag)) "Missing launcher signal: $flag"
}
# Desktop playback is independent of app discovery and remembered browser state.
Assert-Launcher ($launcher.Contains('--autoplay-policy=no-user-gesture-required')) 'Missing desktop autoplay policy.'
Assert-Launcher ($launcher.Contains('$null -ne $handle -and $handle -ne [IntPtr]::Zero') -and $launcher.Contains('if ($process.HasExited) { break }')) 'Guard the window handle before passing it to Win32.'
Assert-Launcher ($launcher.Contains('[Eclipse.Desktop]::Screen($target)')) 'A launch monitor is required when the app is late.'
Assert-Launcher (-not $launcher.Contains('Test-LaunchForeground')) 'A focus change must not cancel startup.'
Assert-Launcher ($launcher.Contains('[Eclipse.Film]::new') -and $launcher.Contains('[Eclipse.Activation]::Start()')) 'Missing native startup path.'
# Replay the incident with a fake monotonic clock. The first activation
# reports success while the older instance is shutting down for five seconds.
foreach ($case in @(
    @{ Name='already open'; VisibleAt=0; Expected='' },
    @{ Name='cold launch'; VisibleAt=2; Expected='0' },
    @{ Name='quick reopen'; VisibleAt=7; Expected='0,6' },
    @{ Name='second request lost'; VisibleAt=16; Expected='0,6,14' },
    @{ Name='unavailable'; VisibleAt=40; Expected='0,6,14' }
)) {
    $requests = @()
    $previous = -100
    for ($tick=0; $tick -le 320; $tick++) {
        $now = $tick / 10.0
        if (Test-ActivationDue ($now -ge $case.VisibleAt) $requests.Count ($now - $previous)) {
            $requests += $now
            $previous = $now
        }
    }
    Assert-Launcher (($requests -join ',') -eq $case.Expected) ("Retry timing failed for " + $case.Name)
}
Write-Output 'Five activation scenarios passed.'
Assert-Launcher ($launcher.Contains('CodexEclipsePreview') -and $launcher.Contains('CodexEclipseLauncher')) 'The preview must not hold the startup mutex.'
$player = [IO.File]::ReadAllText((Join-Path $Root 'cinema.js'))
$html = [IO.File]::ReadAllText((Join-Path $Root 'animation.html'))
Assert-Launcher (-not $player.Contains('codexEclipse.muted')) 'Never persist or inherit a mute between launches.'
Assert-Launcher ($html -notmatch '<(button|nav)\b|<(audio|video)\b[^>]*\scontrols\b') 'Do not overlay controls on the animation.'
if ($CheckPackage) {
    foreach ($file in $files) {
        Assert-Launcher ((Get-Item -LiteralPath (Join-Path $Root $file)).Length -gt 0) "Empty file: $file"
    }
    $art = @(Get-ChildItem -LiteralPath (Join-Path $Root 'art') -File -Recurse)
    Assert-Launcher ($art.Count -gt 0) 'Missing art.'
    foreach ($file in $art) { Assert-Launcher ($file.Length -gt 0) "Empty art file: $($file.FullName)" }
    Write-Output "Checked $($files.Count) runtime files and $($art.Count) art files."
}
Write-Output 'Launcher checks passed.'
