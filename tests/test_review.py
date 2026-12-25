import csv
from uuid import uuid4

import pytest

from server.subtitles import Project
from tools.prepare_review import prepare


def project(strategy):
    cues=[]
    runs=[]
    for i,text in enumerate(["=A3","先等一下","有问题的一行"]):
        attr=dict(strategy=strategy,model="fixture-model",prompt="test",runId=uuid4())
        cue=dict(id=uuid4(),zh=text,ja="テスト"+strategy,source="ai",ai=attr,start=i*1000,end=(i+1)*1000)
        cues.append(cue)
        runs.append(dict(**attr,cueId=cue['id'],provider="mock.invalid",ms=100,state="filled",at="2026-12-24"))
    return Project(schemaVersion=1,id=uuid4(),revision=1,name=strategy,selected=0,cues=cues,attempts=runs,sample=False)


def test_review_excludes_manual_and_formula_escapes(tmp_path):
    a,b=project("A"),project("B")
    a.cues[2].source="manual"
    path,summary=prepare(a,b,tmp_path)
    assert summary['excluded']==[3] and summary['paired']==2
    with (path/"日译盲评.csv").open(encoding="utf-8-sig") as f:
        reviews=list(csv.DictReader(f))
    with (path/"仅准备方"/"盲评映射.csv").open(encoding="utf-8-sig") as f:
        keys=list(csv.DictReader(f))
    assert reviews[0]["当前中文"]=="'=A3"
    assert len(reviews)==len(keys)==2
    for row,key in zip(reviews,keys):
        assert key["备注"]==f"左 {row['左译'][-1]}，右 {row['右译'][-1]}"
        assert row["匿名题号"]==key["匿名题号"]
        assert row['左准确']=='' and row['评分日期']==''


@pytest.mark.parametrize("change",["time","source","model","strategy"])
def test_review_refuses_unmatched_conditions(tmp_path,change):
    a,b=project("A"),project("B")
    if change=="time":b.cues[1].end+=1
    if change=="source":b.cues[1].zh="另外一句"
    if change=="model":b.attempts[0].model="different-model"
    if change=="strategy":b.cues[0].ai.strategy="A"
    with pytest.raises(ValueError):prepare(a,b,tmp_path)
    assert not list(tmp_path.iterdir())
