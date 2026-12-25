"""Local asset checks. Only running this module as a script downloads weights."""
from functools import lru_cache
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

BASE = Path(__file__).resolve().parents[1]
MODELS = BASE / "models/sensevoice"
SOURCE = ("https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/"
          "resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/")
FILES = {
    "model.int8.onnx": (SOURCE + "model.int8.onnx", 239233841,
                        "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51"),
    "tokens.txt": (SOURCE + "tokens.txt", 315894,
                   "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc"),
    "silero_vad.onnx": ("https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx",
                        643854, "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6"),
}


@lru_cache(maxsize=12)
def digest(path: Path, modified: int):
    h = sha256()
    with path.open("rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def verified(path: Path, size: int, expected: str):
    try:
        stat = path.stat()
        return stat.st_size == size and digest(path, stat.st_mtime_ns) == expected
    except OSError:
        return False


def install():
    MODELS.mkdir(parents=True, exist_ok=True)
    for name, (url, size, expected) in FILES.items():
        target = MODELS / name
        if verified(target, size, expected):
            print(name, "verified")
            continue
        print("Downloading", name, flush=True)
        with NamedTemporaryFile(dir=MODELS, suffix=".partial", delete=False) as out:
            part = Path(out.name)
        try:
            with urlopen(url, timeout=120) as source, part.open("wb") as out:
                while block := source.read(1024 * 1024):
                    out.write(block)
                    print(f"\r{out.tell()/size:.0%}", end="", flush=True)
            if not verified(part, size, expected):
                raise SystemExit("File integrity check failed: " + name)
            part.replace(target)
            print(" verified")
        finally:
            part.unlink(missing_ok=True)


if __name__ == "__main__":
    install()
