import asyncio
import json
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from server import app as service, provider, translation

P = '/api/translation'
KEY = "synthetic-fixture-value"


@pytest.fixture
def cfg(monkeypatch,tmp_path):
    settings = provider.Settings("https://mock.invalid/internal/v1","fixture-01",KEY,1,1,2)
    monkeypatch.setattr(provider,"settings",lambda:settings)
    monkeypatch.setattr(service,"STORE",tmp_path)
    return settings


@pytest.fixture
def api(cfg):
    with TestClient(service.app,base_url="http://127.0.0.1:18765") as client:
        yield client
    translation.batches.clear()


def query(strategy='B'):
    cues=[dict(id=str(uuid4()),start=i*1000,end=(i+1)*1000,zh=text,ja='')
          for i,text in enumerate(['不相关的第1句','小心操作','先焖蒸咖啡粉','否','不能发送的第五句'])]
    prefs=dict(tone="polite",terms=[
        dict(zh="咖啡",ja="コーヒー"),dict(zh="咖啡粉",ja="コーヒー粉"),
        dict(zh="焖蒸",ja="蒸らし",variants=["蒸らします"]),dict(zh="香水",ja="香水")])
    project=dict(schemaVersion=1,id=str(uuid4()),name="不该发送的标题",revision=0,cues=cues,
                 sample=False,mediaName="private.mp4",selected=2,preferences=prefs)
    return dict(project=project,mode="fill",strategy=strategy,targets=[cues[2]["id"]])


@pytest.mark.parametrize('bad',[
    'null','{}','["こんにちは"]','{"id":1,"ja":"译文","ja":"重复"}',
    '{"id":1,"ja":"ok","notes":""}','{"id":2,"ja":"ok"}','{"id":true,"ja":"日"}',
    '{"id":"1","ja":"失配"}','{"id":1,"ja":""}','{"id":1,"ja":"  "}',
    '{"id":1,"ja":"a\\n\\nb"}','{"id":1,"ja":"00 --> 01"}','説明 {"id":1,"ja":"ok"}',
])
def test_wrong_id_or_unsupported_structure(bad):
    with pytest.raises(provider.ModelFailure):
        provider.validate_content(bad,1)


def test_minimized_payload_and_confirmation_are_enforced(api,monkeypatch,cfg):
    q=query()
    calls=[]
    async def fake(settings,body,number):
        assert settings is cfg
        calls.append(body)
        return {"ja":"テスト"}
    monkeypatch.setattr(provider,'invoke',fake)
    view=api.post(P+'/preview',json=q)
    assert view.status_code==200, view.text
    assert KEY not in view.text and KEY not in api.get(P+'/status').text
    item=view.json()['items'][0]
    body=item['body']
    data=json.loads(body['messages'][1]['content'])
    assert data['before']=='小心操作' and data['after']=='否'
    assert data['id']==3 and data['zh']=='先焖蒸咖啡粉'
    assert [t['zh'] for t in data['terms']]==['焖蒸','咖啡粉']
    assert data['terms'][0]['variants']==['蒸らします']
    for text in ['不相关的第1句','第五句','private.mp4','不该发送的标题','香水',q['project']['id'],item['cueId']]:
        assert text not in json.dumps(body,ensure_ascii=False)
    path=P+'/'+view.json()['batch']+'/run'
    payload={'cueId':item['cueId'],'approved':False}
    assert api.post(path,json=payload).status_code==403
    assert api.post(path,json=dict(payload,approved="true")).status_code==422
    assert api.post(path,json=dict(payload,approved=True,body={})).status_code==422
    assert not calls
    payload['approved']=True
    assert api.post(path,json=payload,headers={"Origin":"https://example.org"}).status_code==403
    assert api.post(path,json=payload).json()['ja']=='テスト'
    assert calls==[body]
    assert api.post(path,json=payload).status_code==409


def test_joint_translation_is_one_request_with_two_adjacent_ids(api, monkeypatch):
    q = query()
    q["mode"] = "pair"
    ids = [c["id"] for c in q["project"]["cues"]]
    for indices in ([2], [2, 4], [3, 2], [4, 0], [2, 2]):
        q["targets"] = [ids[i] for i in indices]
        assert api.post(P+"/preview", json=q).status_code == 422
    q["targets"] = ids[1:3]
    view = api.post(P+"/preview", json=q).json()
    item, = view["items"]
    assert item["partnerId"] == ids[2]
    data = json.loads(item["body"]["messages"][1]["content"])
    assert [x["id"] for x in data["items"]] == [2, 3]
    assert "before" not in data and "after" not in data
    assert data["terms"][0]["zh"] == "焖蒸"
    async def fake(settings, body, expected):
        assert expected == (2, 3)
        return {"ja":"学校で", "partnerJa":"教えます。"}
    monkeypatch.setattr(provider, "invoke", fake)
    result = api.post(P+"/"+view["batch"]+"/run", json={"cueId":ids[1], "approved":True})
    assert result.json()["partnerJa"] == "教えます。"


@pytest.mark.parametrize("rows", [[], [{"id":2,"ja":"有"}], [{"id":2,"ja":"有"},{"id":2,"ja":"有"}],
                                  [{"id":3,"ja":"有"},{"id":2,"ja":"有"}], [{"id":2,"ja":"有"},{"id":3,"ja":""}]])
def test_pair_response_is_atomic(rows):
    with pytest.raises(provider.ModelFailure):
        provider.validate_content(json.dumps({"items":rows}), (2,3))
    assert provider.validate_content('{"items":[{"id":2,"ja":"一"},{"id":3,"ja":"二"}]}', (2,3)) == ["一","二"]


def test_baseline_and_cancel(api):
    view=api.post(P+'/preview',json=query('A')).json()
    assert json.loads(view['items'][0]['body']['messages'][1]['content'])=={'zh':'先焖蒸咖啡粉','id':3}
    path=P+'/'+view["batch"]
    assert api.delete(path).status_code==200
    assert api.post(path+'/run',json={'cueId':view['items'][0]['cueId'],'approved':True}).status_code==409


def test_settings_change_rejects_existing_ticket(api,monkeypatch):
    v=api.post(P+'/preview',json=query()).json()
    monkeypatch.setattr(provider,'settings',lambda:provider.Settings('','',''))
    assert api.post(P+'/'+v['batch']+'/run',json={'cueId':v['items'][0]['cueId'],'approved':True}).status_code==409
    offline=api.post(P+'/preview',json=query()).json()
    assert offline['batch'] is None and not offline['configured']


def test_skip_locked_preserve_candidate(api):
    q=query()
    q['project']['cues'][2].update(ja="原稿",locked=True)
    assert api.post(P+'/preview',json=q).status_code==409
    view=api.post(P+'/preview',json=dict(q,mode="candidate")).json()
    assert "原稿" not in json.dumps(view,ensure_ascii=False)
    q['project']['preferences']['terms'].append(dict(zh="咖啡粉",ja="別名"))
    assert api.post(P+'/preview',json=q).status_code==422


@pytest.mark.parametrize('code,category',[(401,'auth'),(429,'limit'),(404,'model'),(503,'service'),(302,'service'),(402,'balance')])
def test_transport_errors_do_not_leak_body_or_key(api,monkeypatch,code,category):
    async def post(self,url,**kw):
        assert kw['headers']['Authorization']=='Bearer '+KEY
        return httpx.Response(code,text='private-sentence '+KEY)
    monkeypatch.setattr(httpx.AsyncClient,'post',post)
    view=api.post(P+'/preview',json=query()).json()
    answer=api.post(P+'/'+view['batch']+'/run',json={'cueId':view['items'][0]['cueId'],'approved':True})
    assert answer.json()['failure']==category
    assert 'private-sentence' not in answer.text and KEY not in answer.text


def test_timeout_and_unavailable_usage(cfg,monkeypatch):
    async def post(*a,**k):
        raise httpx.ReadTimeout("simulated")
    monkeypatch.setattr(httpx.AsyncClient,'post',post)
    with pytest.raises(provider.ModelFailure,match='timeout'):
        asyncio.run(provider.invoke(cfg,{},1))
    assert provider.usage_info(cfg,{})=={}
    assert provider.usage_info(provider.Settings('','',''),{"usage":{"prompt_tokens":2,"completion_tokens":8}})=={
        'inputTokens':2,'outputTokens':8}


def test_untrusted_endpoint_and_credentials(monkeypatch,tmp_path):
    file=tmp_path/'.env'
    monkeypatch.setattr(provider,'ENV',file)
    for name in list(provider.os.environ):
        if name.startswith("FL_") or name=="FRAMELINGO_TEST_MODE":
            monkeypatch.delenv(name)
    for address in ['http://example.com','https://example.com?k=secret','https://user:pw@example.com']:
        file.write_text('FL_BASE_URL='+address)
        with pytest.raises(ValueError):
            provider.settings()
    file.write_text('FL_BASE_URL=https://example.com/v1\nFL_MODEL=fixture\nFL_API_KEY='+KEY)
    assert provider.settings().available
    assert KEY not in str(provider.settings().public()) and KEY not in repr(provider.settings())


def test_minimal_and_full_address(monkeypatch,tmp_path):
    for name in list(provider.os.environ):
        if name.startswith("FL_") or name=="FRAMELINGO_TEST_MODE":
            monkeypatch.delenv(name)
    file=tmp_path/'.env'
    monkeypatch.setattr(provider,"ENV",file)
    file.write_text('FL_BASE_URL=https://example.com/v1/chat/completions/\nFL_MODEL=fixture\nFL_REQUEST_MODE=minimal\nFL_API_KEY='+KEY)
    cfg=provider.settings()
    assert cfg.public()['endpoint']=='https://example.com/v1/chat/completions'
    p=translation.Preview.model_validate(query()).project
    assert set(translation.payload(p,0,'B',cfg))=={'model','messages'}
    assert provider.validate_content('{"id":4,"ja":"いいえ。"}',4)=='いいえ。'


def test_v1_project_roundtrip_does_not_require_m2_fields(api):
    original=query()['project']
    original.pop('preferences')
    path='/api/projects/'+original['id']
    assert api.put(path,json=original).status_code==200
    updated=api.get(path).json()
    updated['preferences']=dict(tone='plain',terms=[])
    assert api.put(path,json=updated).status_code==200
    current=api.get(path).json()
    assert current['cues']==updated['cues'] and current['preferences']==updated['preferences']
