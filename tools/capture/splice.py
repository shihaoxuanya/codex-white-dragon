"""Check decoded H.264 joins, including the centre crop used for 16:9."""
from pathlib import Path
import os, shutil, subprocess
import numpy as np

root = Path(__file__).resolve().parents[2]
ff = os.getenv('FFMPEG') or shutil.which('ffmpeg') or r'C:\Program Files (x86)\textToSpeechMaster\ffmpeg.exe'


def sample(path, start):
    raw = subprocess.check_output([
        ff, '-nostdin', '-v', 'error', '-xerror', '-ss', str(start), '-i', str(root / path),
        '-an', '-vf', 'crop=1920:1080,scale=960:540:flags=area,format=gray',
        '-frames:v', '12', '-f', 'rawvideo', 'pipe:1'])
    frames = np.frombuffer(raw, dtype='uint8').reshape(-1, 540, 960)
    assert len(frames) == 12, (path, start, len(frames))
    return frames.astype(np.int16)


def join(label, prev, nxt):
    # Compare interframe distance at the splice to the adjacent 22 frames.
    joined = np.concatenate((prev, nxt))
    for name, roi in [('scene', joined), ('face', joined[:, 126:251, 615:751])]:
        deltas = np.abs(np.diff(roi, axis=0)).mean(axis=(1, 2))
        seam = deltas[11]
        typical = np.median(np.delete(deltas, 11))
        print(f'{label}, {name}: {seam:.3f} splice, {typical:.3f} median, {seam/typical:.2f}x')
        assert .12 * typical < seam < 2.7 * typical, (label, name, deltas)


if __name__ == '__main__':
    tail = 'Codex-Eclipse-Coda.mp4'
    first = sample(tail, 0)
    join('Loop', sample(tail, 11.8), first)
    for path in ['Codex-Eclipse-Wide.mp4', 'Codex-Eclipse.mp4']:
        if (root/path).exists():
            join(path, sample(path, 17.4), first)
