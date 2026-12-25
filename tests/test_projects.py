from uuid import uuid4

import server.app as service
from tests.test_service import client, make


def create(api):
    p = make(api)
    p["preferences"] = {"tone": "polite", "terms": []}
    p["attempts"] = [dict(runId=str(uuid4()), cueId=p["cues"][0]["id"], at="test", model="test",
                          provider="test", strategy="B", prompt="v1", state="filled", ms=1)]
    path = "/api/projects/" + p["id"]
    assert api.put(path, json=p).status_code == 200
    return path, api.get(path).json()


def change(api, path, action, revision=1, **extra):
    return api.post(path+"/manage", json=dict(action=action, revision=revision, **extra))


def test_independent_named_copy_and_rename(client):
    path, p = create(client)
    copied = change(client, path, "copy", name=" 翻译备份 ").json()
    result = client.get("/api/projects/"+copied["id"]).json()
    assert copied["id"] != p["id"]
    assert result == dict(p, name="翻译备份", id=copied["id"], attempts=[])
    assert change(client, path, "rename", name=" 新名称 ").json()["revision"] == 2
    assert client.get(path).json() == dict(p, name="新名称", revision=2)
    assert client.get("/api/projects/"+copied["id"]).json() == result
    assert change(client, path, "trash").status_code == 409


def test_recycle_restore_and_stale_editors(client):
    path, p = create(client)
    assert change(client, path, "purge").status_code == 404
    assert change(client, path, "trash").status_code == 200
    assert not client.get("/api/projects").json()
    item, = client.get("/api/trash").json()
    assert item["id"] == p["id"]
    assert client.get(path).status_code == 404
    for version in [0, 1]:
        assert client.put(path, json=dict(p, revision=version)).status_code == 409
    assert change(client, path, "restore").status_code == 200
    assert client.get(path).json() == dict(p, revision=2)
    assert client.put(path, json=p).status_code == 409
    assert change(client, path, "trash", 2).status_code == 200
    assert change(client, path, "purge").status_code == 409
    assert change(client, path, "purge", 2).status_code == 200
    assert client.put(path, json=p).status_code == 409
    assert not client.get("/api/trash").json()
    assert not list(service.STORE.rglob("*.json"))


def test_failed_restore_keeps_recycled_project(client, monkeypatch):
    path, p = create(client)
    change(client, path, "trash")
    replace = service.os.replace
    def fail(source, dest):
        if dest.parent == service.STORE:
            raise PermissionError
        replace(source, dest)
    monkeypatch.setattr(service.os, "replace", fail)
    assert change(client, path, "restore").status_code == 507
    item, = client.get("/api/trash").json()
    assert not client.get("/api/projects").json()
    monkeypatch.setattr(service.os, "replace", replace)
    assert change(client, path, "restore", item["revision"]).status_code == 200
    assert client.get(path).json()["cues"] == p["cues"]


def test_invalid_operations_do_not_change_data(client):
    path, p = create(client)
    for action, name in [("rename"," "),("copy",""),("rename","名"*161),("delete","x")]:
        assert change(client,path,action,name=name).status_code == 422
    assert change(client,path,"trash",0).status_code == 422
    assert client.post(path+"/manage",json={"action":"trash","revision":1},headers={"Origin":"https://example.org"}).status_code==403
    assert client.post(path+"/manage",content='{"action":"trash","revision":1}').status_code==415
    assert client.get(path).json() == p
