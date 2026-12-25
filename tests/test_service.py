from uuid import uuid4

import pytest
import srt
from fastapi.testclient import TestClient

import server.app as service
from server.subtitles import parse_srt


SRT = "7\r\n00:00:00,005 --> 00:00:02,210\r\n品牌Ａ\r\n第二行\r\n\r\n7\r\n00:00:04,000 --> 00:00:06,123\r\n还要等 5 秒。"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "STORE", tmp_path)
    with TestClient(service.app, base_url="http://127.0.0.1:18765") as api:
        yield api


def make(client):
    data = client.post("/api/import", content=SRT.encode("utf-8-sig")).json()
    assert data["duplicate"]
    cues = data["cues"]
    assert cues[0]["zh"] == "品牌Ａ\n第二行"
    assert cues[0]["id"] != cues[1]["id"]
    for c, ja in zip(cues, ["ブランドＡ\n次の行", "あと5秒待ちます。"]):
        c.update(ja=ja, source="manual", confirmed=True, locked=True)
    return dict(name="测试", id=str(uuid4()), schemaVersion=1, revision=0, cues=cues,
                sample=False, selected=1, mediaName="demo.mp4", duration=72000)


@pytest.mark.parametrize("invalid", [
    b"", b"\xff", b"\x00", b"1\n00:00:00,000 --> 00:00:00,000\nnothing",
    b"1\n00:00:00,000 --> 00:00:62,000\nbad",
    b"1\n00:00:02,000 --> 00:00:01,000\nbad", b"1\n00:00:00,000 --> 00:00:02,000\n\n",
    (SRT + "\r\n\r\n3\r\n00:00:01,000 --> 00:00:02,000\r\nx").encode(),
    SRT.replace("\r\n\r\n", "\r\n").encode()
])
def test_bad_records_are_not_skipped(invalid):
    with pytest.raises(ValueError):
        parse_srt(invalid)


@pytest.mark.parametrize("bilingual", [False, True])
def test_independent_roundtrip(client, bilingual):
    p = make(client)
    result = client.post("/api/export", json=p, params={"bilingual":bilingual})
    assert result.status_code == 200
    cues = list(srt.parse(result.content.decode("utf-8"), ignore_errors=False))
    assert [c.index for c in cues] == [1, 2]
    for c, original in zip(cues, p["cues"]):
        assert round(c.start.total_seconds()*1000) == original["start"]
        assert round(c.end.total_seconds()*1000) == original["end"]
        expected = original["ja"] + ("\n" + original["zh"] if bilingual else "")
        assert c.content == expected


def test_empty_export_rejected(client):
    p = make(client)
    p["cues"][0].update(ja=" ", confirmed=False)
    assert client.post("/api/export", json=p).status_code == 422


def test_dashboard_summaries_do_not_expose_source_material(client):
    p = make(client)
    path = "/api/projects/" + p["id"]
    assert client.put(path, json=p).status_code == 200
    item, = client.get("/api/projects").json()
    assert set(item) == {"id", "revision", "name", "sample", "video", "duration", "translated", "confirmed", "count", "updated"}
    assert item["video"] and item["duration"] == 72000
    assert item["translated"] == item["confirmed"] == item["count"] == 2
    p.update(revision=1, mediaName="", duration=None)
    p["cues"][0].update(ja="", confirmed=False, locked=False, source="empty")
    assert client.put(path, json=p).status_code == 200
    item, = client.get("/api/projects").json()
    assert not item["video"] and item["duration"] == 6123
    assert item["translated"] == item["confirmed"] == 1


def test_persist_conflict_and_recovery(client, monkeypatch):
    p = make(client)
    path = "/api/projects/" + p["id"]
    assert client.put(path, json=p).json() == {"revision":1}
    assert client.put(path, json=p).status_code == 409
    old = client.get(path).json()
    assert old == dict(p, revision=1)
    assert client.get("/api/projects").json()[0]["confirmed"] == 2

    def fail(*args):
        raise PermissionError()

    monkeypatch.setattr(service.os, "replace", fail)
    assert client.put(path, json=dict(old, name="新名字")).status_code == 507
    assert client.get(path).json() == old
    assert not list(service.STORE.glob("*.tmp"))


def test_corrupt_project_retained(client):
    p = make(client)
    file = service.STORE / (p["id"] + ".json")
    file.write_bytes(b"damaged")
    path = "/api/projects/" + p["id"]
    assert client.get(path).status_code == 409
    assert client.put(path, json=p).status_code == 409
    assert file.read_bytes() == b"damaged"


def test_origin_and_version(client):
    assert client.post("/api/import", content=SRT.encode(), headers={"Origin":"https://example.org"}).status_code == 403
    p = make(client)
    assert client.put("/api/projects/" + p["id"], json=dict(p, schemaVersion=2)).status_code == 422
    assert not list(service.STORE.glob("*.json"))
