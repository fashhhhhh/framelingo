"""Prepare local, disposable test MP4s from the upstream ASR example and our silent demo."""
from pathlib import Path
import subprocess
from urllib.request import urlopen

import imageio_ffmpeg

from server.asr_weights import BASE, SOURCE, verified


def main():
    folder = BASE / "tmp"
    folder.mkdir(exist_ok=True)
    sample = folder / "zh.wav"
    digest = "b77f1794fe374a0ba1ee1dc458bfaf9349496cbbfc32780c50ba3c5a7ad8e373"
    if not sample.exists():
        with urlopen(SOURCE + "test_wavs/zh.wav", timeout=45) as stream:
            sample.write_bytes(stream.read())
    if not verified(sample, 178988, digest):
        raise SystemExit("Unexpected tmp/zh.wav, use the upstream Chinese speech example.")
    for name, loops, filters in [
        ("asr-probe", 0, []), ("asr-silent", 0, ["-af", "volume=0"]),
        ("asr-long", 10, []), ("asr-delay", 0, ["-af", "adelay=1500:all=1"]),
    ]:
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-nostdin", "-loglevel", "error",
                        "-i", str(BASE / "public/demo.mp4"), "-stream_loop", str(loops), "-i", str(sample),
                        "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", *filters,
                        "-t", str(5.592 * (loops+1) + (1.5 if name=="asr-delay" else 0)),
                        "-y", str(folder / f"{name}.mp4")], check=True)


if __name__ == "__main__":
    main()
