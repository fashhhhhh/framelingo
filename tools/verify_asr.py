"""Read only generated test projects. Exercise the real local ASR and independently parse the download."""
from datetime import timedelta
from importlib.metadata import version
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

import srt
from fastapi.testclient import TestClient

from server import app as service

TMP = Path(__file__).resolve().parents[1] / "tmp"


def readback():
    stats = json.loads((TMP / "m3-stats.json").read_text(encoding="utf-8"))
    result = list(srt.parse((TMP / "m3-check.srt").read_text(encoding="utf-8")))
    assert len(result) == 1
    item = result[0]
    for p in sorted((TMP / "translation-tests").glob("*/*.json"), reverse=True):
        data = json.loads(p.read_text(encoding="utf-8"))
        if (data.get("asr") or {}).get("at") != stats["at"]:
            continue
        cue = data["cues"][0]
        assert item.content == cue["ja"] + "\n" + cue["zh"] and cue["ja"]
        assert item.start == timedelta(milliseconds=cue["start"])
        assert item.end == timedelta(milliseconds=cue["end"])
        assert cue["zh"] != cue["original"]["zh"] and stats["textChanges"] == 1
        return dict(parser="srt " + version("srt"), lines="ja / zh", start=cue["start"],
                    end=cue["end"], exactMatch=True, at=stats["at"])
    raise RuntimeError("Run the ASR browser test before checking its output")


def measure(client, name):
    path = TMP / f"asr-{name}.mp4"
    r = client.post("/api/asr/jobs/"+str(uuid4()), headers={"Content-Type":"video/mp4"},
                    content=path.read_bytes())
    assert r.status_code == (422 if name=="silent" else 200)
    data = r.json()
    times = [[c["start"],c["end"]] for c in data.get("cues",[])]
    assert not list((service.STORE / ".asr").iterdir())
    return dict(case=name, status=r.status_code, **data.get("asr",{}), segments=len(times),
                intervalsMs=times, residualFiles=0)


def main():
    check = readback()
    with TemporaryDirectory(dir=TMP) as testdir:
        service.STORE = Path(testdir)
        with TestClient(service.app) as client:
            runs = [measure(client, name) for name in ("probe","delay","long","silent")]
    result = json.dumps(dict(browserReadback=check, service=runs), ensure_ascii=False, indent=2)
    (TMP / "asr-measures.json").write_text(result,encoding="utf-8")
    print(result)


if __name__ == "__main__":
    main()
