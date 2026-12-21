"""Build the portable Windows release and verify every file by content."""
from argparse import ArgumentParser
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import ZipFile, ZIP_DEFLATED, ZIP_STORED

root = Path(__file__).resolve().parents[1]
manifest = [
    "ART.md", "README.md", "Eclipse-Preview.png", "Transition-Compare.mp4", "Codex-Eclipse.mp4", "Codex-Eclipse-Wide.mp4",
    "animation.html", "cinema.js", "Codex-Eclipse-Coda.mp4", "art/rig.js", "art/textures.js",
    "Install-Codex.vbs", "install.ps1", "launcher.ps1", "EclipseHost.cs", "Preview-Animation.vbs",
    "Start-Codex-Animation.vbs", "score.wav", "white-dragon-icon.ico",
    "art/dawn.png", "art/dragoness.png", "art/eclipse.svg", "art/horizon.png",
    "art/iris.png", "art/tempest.png", "art/welcome.png", "art/eclipse-portrait.png",
    "tools/icon.cjs", "tools/music/compose.py", "tools/launcher/browser.cjs",
    "tools/launcher/Test-EclipseLauncher.ps1", "tools/capture/render.cjs",
    "tools/capture/splice.py", "tools/capture/continuity.cjs", "tools/rig-assets.cjs", "tools/capture/motion.py", "tools/capture/README.md", "tools/package.py"
]
options = ArgumentParser(description=__doc__)
options.add_argument("--replace", action="store_true", help="Replace the current archive only after validation")
archive = root / "Codex-Eclipse-Windows.zip"
if not options.parse_args().replace and archive.exists():
    options.error("Archive exists. Rename it or use --replace.")
folder = "Codex-Eclipse/"
for file in manifest:
    assert (root / file).is_file() and (root / file).stat().st_size, file
with NamedTemporaryFile(dir=root, prefix="eclipse-", suffix=".zip.tmp", delete=False) as tmp:
    pending = Path(tmp.name)
try:
    with ZipFile(pending, 'w', compression=ZIP_DEFLATED, compresslevel=8) as z:
        for file in manifest:
            z.write(root / file, folder+file, ZIP_STORED if file.endswith(('.mp4','.png','.ico')) else ZIP_DEFLATED)
    with ZipFile(pending) as z:
        assert len(z.namelist()) == len(manifest)
        for file in manifest:
            assert z.read(folder+file) == (root / file).read_bytes(), file
    pending.replace(archive)
finally:
    pending.unlink(missing_ok=True)
print(f"Verified all {len(manifest)} files in {archive.name} ({archive.stat().st_size/2**20:.2f} MiB)")

