from pathlib import Path
import os
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from server import app as service, asr
from server.recognize import split_result
from server.asr_weights import verified

MP4 = {"content-type": "video/mp4"}
ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "tmp"
prepared = pytest.mark.skipif(os.getenv("FRAMELINGO_ASR_TESTS") != "1", reason="ASR assets optional")


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "STORE", tmp_path)
    with TestClient(service.app) as c:
        yield c
    assert asr.active is None
    assert not list((tmp_path / ".asr").glob("*"))


def path():
    return "/api/asr/jobs/" + str(uuid4())


def test_no_model_keeps_import(client, monkeypatch, tmp_path):
    monkeypatch.setattr(asr, "MODELS", tmp_path)
    assert client.get("/api/asr/status").json()["ready"] is False
    result = client.post(path(), headers=MP4, content=b"broken")
    assert result.status_code == 503 and "安装本地转写" in result.json()["detail"]
    assert client.post("/api/import", content=b"1\n00:00:00,010 --> 00:00:02,000\nTest").status_code == 200


def test_deny_invalid_upload(client):
    assert client.post(path(), content=b"test").status_code == 415
    assert client.post(path(), content=b"abc", headers={**MP4,"origin":"https://example.com"}).status_code == 403
    assert client.get(path()).status_code == 404


def test_cancel_wrong_id_does_not_interrupt(client, monkeypatch):
    token = uuid4()
    job = asr.Job(token)
    monkeypatch.setattr(asr, "active", job)
    monkeypatch.setattr(asr, "requirements", lambda: ("ffmpeg", ""))
    try:
        assert client.post(path(), headers=MP4, content=b"test").status_code == 409
        assert client.delete(path()).status_code == 200
        assert not job.canceled
        assert client.get("/api/asr/jobs/"+str(token)).json()["phase"] == "reading"
    finally:
        asr.active = None


def test_startup_only_cleans_scratch_files(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "STORE", tmp_path)
    scratch = tmp_path / ".asr"
    old = scratch / "task-abcdef01"
    old.mkdir(parents=True)
    for name in ("input.mp4", "audio.wav"):
        (old / name).touch()
    user = scratch / "other"
    user.mkdir()
    (user / "input.mp4").touch()
    with TestClient(service.app):
        assert not old.exists() and (user / "input.mp4").exists()


def test_malformed_model_detected(tmp_path):
    bogus = tmp_path / "model.onnx"
    bogus.write_bytes(b"bad")
    assert not verified(bogus,3,"0"*64)


def test_early_comma_preferred_to_cutting_a_long_clause():
    text = "来这里见面，具体的位置就在这座城市新建的那一座火车站旁边。"
    parts = split_result(text, list(text), [i*.22 for i in range(len(text))], 0, 0, 7200)
    assert parts[0]["zh"] == "来这里见面，"
    assert "火车站" in parts[-1]["zh"]
    assert "".join(p["zh"] for p in parts) == text


def test_length_limit_does_not_orphan_last_word():
    text = "这边是火车站。"
    parts = split_result(text, list(text), [0, 1, 2, 3, 4, 6, 6.3], 0, 0, 6800)
    assert parts == [{"start": 0, "end": 6800, "zh": text}]


def test_timing_uses_token_offsets():
    line = "第一句。第二句。"
    parts = split_result(line, list(line), [i*.5 for i in range(8)], 800, 800, 4800)
    assert [p["zh"] for p in parts] == ["第一句。","第二句。"]
    assert parts[0]["end"] == parts[1]["start"] == 2710
    assert parts[0]["start"] == 800 and parts[-1]["end"] == 4800


@pytest.mark.parametrize("times", [[],[0,1],[1,0,.5]])
def test_unaligned_keeps_vad(times):
    assert split_result("1。2", ["1","。","2"], times, 0, 0, 3300) == [
        {"start":0,"end":3300,"zh":"1。2"}]
    assert not split_result("。", [], [], 0, 0, 100)


def test_failed_worker_does_not_leave_audio(client, monkeypatch):
    async def fail(cmd, request, job, decoding=False):
        assert not decoding
        Path(cmd[-1]).touch()
        raise OSError("simulated failure")
    monkeypatch.setattr(asr, "requirements", lambda: ("ffmpeg", ""))
    monkeypatch.setattr(asr, "run", fail)
    response = client.post(path(), headers=MP4, content=b"test")
    assert response.status_code == 507 and "simulated" not in response.text


@prepared
@pytest.mark.parametrize("name,reason", [
    ("demo","没有音轨"), ("asr-silent","没有识别到"), ("broken","解码失败"), ("empty","为空")
])
def test_actual_decode_error(client, name, reason):
    if name in ("demo","asr-silent"):
        file = ROOT / "public/demo.mp4" if name=="demo" else SAMPLE / "asr-silent.mp4"
        data = file.read_bytes()
    else:
        data = b"broken" if name=="broken" else b""
    result = client.post(path(), headers=MP4, content=data)
    assert result.status_code == 422 and reason in result.json()["detail"]


@prepared
def test_real_voice_timeline(client):
    def transcribe(name):
        r = client.post(path(), headers=MP4, content=(SAMPLE/f"asr-{name}.mp4").read_bytes())
        assert r.status_code == 200
        result = r.json()
        assert result["asr"]["device"] == "CPU"
        assert all(c["ja"] == "" and c["original"]["zh"]==c["zh"] and
                   0 <= c["start"] < c["end"] <= result["asr"]["audioMs"] for c in result["cues"])
        return result["cues"]
    first = transcribe("probe")
    delayed = transcribe("delay")
    many = transcribe("long")
    assert len(first) == len(delayed) == 1
    assert abs(delayed[0]["start"] - first[0]["start"] - 1500) <= 64
    assert len(many) == len({c["id"] for c in many}) == 11
    assert all(a["end"] <= b["start"] for a,b in zip(many, many[1:]))
    assert many[-1]["end"] > 60000
