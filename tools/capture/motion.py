"""Offline luma diagnostic for the 17.60-second film and its live outro.

python tools/capture/motion.py Codex-Eclipse.mp4
python tools/capture/motion.py Codex-Eclipse-Wide.mp4 --beats
python tools/capture/motion.py tail.mp4 --start 17.6
"""
import argparse
import os
import re
import shutil
import subprocess
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

CUTS = [3.70, 6.65, 9.40, 11.72]
BEATS = [2.05, 3.70, 5.25, 6.65, 7.55, 9.40, 10.50, 11.72, 12.57, 13.85, 15.40, 17.60]


def decode(path, ffmpeg):
    # Use actual presentation timestamps, without asking FFmpeg to fill gaps.
    cmd = [ffmpeg, "-nostdin", "-hide_banner", "-nostats", "-xerror", "-i", str(path),
           "-map", "0:v:0", "-vf", "scale=384:216:flags=area:out_range=full,format=gray,showinfo",
           "-vsync", "0", "-f", "rawvideo", "pipe:1"]
    pts, levels, changes, log = [], [], [], deque(maxlen=6)
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
        def read_log():
            for line in proc.stderr:
                if b"showinfo" in line:
                    match = re.search(rb"\bpts_time:\s*([0-9.eE+-]+)", line)
                    if match:
                        pts.append(float(match[1]))
                else:
                    log.append(line.decode(errors="replace").strip())

        with ThreadPoolExecutor(max_workers=1) as pool:
            reader = pool.submit(read_log)
            previous = None
            while raw := proc.stdout.read(384 * 216):
                if len(raw) != 384 * 216:
                    raise RuntimeError("Incomplete frame")
                frame = np.frombuffer(raw, np.uint8).astype(np.int16)
                levels.append(frame.mean())
                if previous is not None:
                    changes.append(np.abs(frame - previous).mean())
                previous = frame
            reader.result()
        if proc.wait() or len(pts) != len(levels) or len(pts) < 2:
            raise RuntimeError("Failed to decode video or timestamps\n" + "\n".join(log))
    return np.array(pts), np.array(levels), np.array(changes)


def intervals(mask, times, minimum=1):
    edges = np.flatnonzero(np.diff(np.r_[0, mask, 0])).reshape(-1, 2)
    spans = [(a, b) for a, b in edges if b - a >= minimum]
    labels = [f"{times[a]:.3f}-{times[b]:.3f}s ({b-a})" for a, b in spans[:5]]
    return ", ".join(labels) + (f" +{len(spans)-5} more" if len(spans) > 5 else "") or "none"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("movie", nargs="?", default="Codex-Eclipse.mp4", type=Path)
    nodes = parser.add_mutually_exclusive_group()
    nodes.add_argument("--cuts", nargs="+", type=float, default=CUTS, help="absolute cut times in seconds")
    nodes.add_argument("--beats", action="store_true", help="report all cues instead of the four main cuts")
    parser.add_argument("--start", default=0, type=float, help="timeline offset used for an excerpt or outro")
    parser.add_argument("--window", default=.25, type=float, help="seconds on either side of each cut")
    parser.add_argument("--ffmpeg", default=os.getenv("FFMPEG") or shutil.which("ffmpeg") or
                        r"C:\Program Files (x86)\textToSpeechMaster\ffmpeg.exe")
    args = parser.parse_args()
    if not args.movie.is_file() or args.window <= 0 or args.start < 0 or not np.isfinite([args.window, args.start, *args.cuts]).all():
        parser.error("Check input file, nonnegative start time, cue times and positive window size")
    times, level, mad = decode(args.movie, args.ffmpeg)
    times += args.start
    t, dy, dt = times[1:], np.diff(level), np.diff(times)
    p50, p95, p99 = np.percentile(mad, [50, 95, 99])
    print(f"{args.movie.name} | {len(times)} frames | {len(dt)/dt.sum():.2f} fps | 384x216 luma (0-255)")
    print(f"Mean |pixel change| (MAD) p50 {p50:.2f}, p95 {p95:.2f}, p99 {p99:.2f} | "
          f"mean brightness (Y) range {level.min():.1f}-{level.max():.1f}")
    print(f"Cut +/-{args.window:.2f}s     MAD / dY at cut    peak MAD @ time     peak |dY| @ time   jumps >=20")

    def report(label, mask, at=None):
        ids = np.flatnonzero(mask)
        if not len(ids):
            return
        a, b = ids[mad[ids].argmax()], ids[abs(dy[ids]).argmax()]
        detail = f"{mad[at]:5.1f} / {dy[at]:+6.1f}" if at is not None else "-"
        print(f"{label:<15} {detail:>14}    {mad[a]:6.1f} @ {t[a]:6.3f}s    "
              f"{dy[b]:+6.1f} @ {t[b]:6.3f}s    {sum(abs(dy[ids]) >= 20):3}")

    outside = np.ones(len(t), dtype=bool)
    report("Global", outside)
    for cut in BEATS if args.beats else args.cuts:
        mask = abs(t - cut) <= args.window
        if times[0] < cut <= t[-1]:
            outside &= ~mask
            report(f"{cut:.3f}s", mask, t.searchsorted(cut))
    report("Outside cuts", outside)
    print("Identical luma pairs:", intervals(mad == 0, times))
    print("Near-holds (MAD <0.25 for >=3 pairs):", intervals(mad < .25, times, 3))
    print("Timestamp gaps (>1.5 frames):", intervals(dt > 1.5 * np.median(dt), times))


if __name__ == "__main__":
    main()
