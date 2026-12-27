"""One permission binds one immutable provider request, including tool feedback."""
import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from server import app as service, provider, translation

ROOT = "/api/translation/"
KEY = "test-agent-only-token"


@pytest.fixture
def local(monkeypatch, tmp_path):
    cfg = provider.Settings("https://fixture.invalid/v1", "agent-fixture", KEY, 1, 1, 2)
    monkeypatch.setattr(provider, "settings", lambda: cfg)
    monkeypatch.setattr(service, "STORE", tmp_path)
    with TestClient(service.app, base_url="http://127.0.0.1:18765") as client:
        yield client
    translation.batches.clear()


def preview(api):
    data = dict(cueId=str(uuid4()), instruction="JSON only", content='{"goal":"校对"}')
    result = api.post(ROOT+"agent/preview", json=data)
    assert result.status_code == 200
    assert KEY not in result.text
    view = result.json()
    return ROOT+view["batch"]+"/run", dict(cueId=data["cueId"], approved=True), view["items"][0]["body"]


def test_agent_exact_body_and_one_time_approval(local, monkeypatch):
    calls = []
    async def fake(self, url, **options):
        assert url == "https://fixture.invalid/v1/chat/completions"
        assert options["headers"] == {"Authorization": "Bearer " + KEY}
        calls.append(options["json"])
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {
                "content": '{"tool":"finish","reason":"保留"}', "reasoning_content": "do not relay"}}],
            "usage": {"prompt_tokens": 120, "completion_tokens": 15}})
    monkeypatch.setattr(httpx.AsyncClient, "post", fake)
    path, approval, body = preview(local)
    assert local.post(path, json=dict(approval, approved=False)).status_code == 403
    assert local.post(path, json=dict(approval, approved=1)).status_code == 422
    assert local.post(path, json=dict(approval, body={})).status_code == 422
    assert local.post(path, json=dict(approval, cueId=str(uuid4()))).status_code == 409
    assert local.post(path, json=approval, headers={"origin": "https://untrusted.invalid"}).status_code == 403
    assert not calls
    result = local.post(path, json=approval)
    assert json.loads(result.json()["content"])["tool"] == "finish"
    assert result.json()["estimatedCny"] == .00015
    assert "do not relay" not in result.text
    assert local.post(path, json=approval).status_code == 409
    assert calls == [body]


def test_agent_stale_configuration_and_cancel(local, monkeypatch):
    path, approval, _ = preview(local)
    assert local.delete(path[:-4]).status_code == 200
    assert local.post(path, json=approval).status_code == 409
    path, approval, _ = preview(local)
    monkeypatch.setattr(provider, "settings", lambda: provider.Settings("", "", ""))
    assert local.post(path, json=approval).status_code == 409
    assert not translation.batches


@pytest.mark.parametrize("content", ["bad json", "[]", '{"a":1,"a":2}', json.dumps({"reason": KEY})])
def test_agent_bad_response_not_relayed(local, monkeypatch, content):
    async def fake(self, url, **options):
        return httpx.Response(200, json={
            "choices": [{"finish_reason": "stop", "message": {"content": content}}]})
    monkeypatch.setattr(httpx.AsyncClient, "post", fake)
    path, approval, _ = preview(local)
    result = local.post(path, json=approval)
    assert result.json()["failure"] == "format"
    assert KEY not in result.text and "content" not in result.json()


def test_frame_preview_only_allows_bounded_inline_images(local):
    frame = dict(ms=18000, url="data:image/jpeg;base64,/9j/2Q==")
    data = dict(cueId=str(uuid4()), instruction="JSON only", content='{"mode":"chat"}')
    for frames in [[dict(frame, url="https://fixture.invalid/image")], [frame]*9, [dict(frame, ms=-1)]]:
        assert local.post(ROOT+"agent/preview", json=dict(data, frames=frames)).status_code == 422
    view = local.post(ROOT+"agent/preview", json=dict(data, frames=[frame])).json()
    assert view["items"][0]["body"]["messages"][1]["content"] == [
        {"type": "text", "text": data["content"]},
        {"type": "image_url", "image_url": {"url": frame["url"]}}]
