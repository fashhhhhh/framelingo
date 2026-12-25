import subprocess
from pathlib import Path
from uuid import uuid4

import imageio_ffmpeg
import pytest
from fastapi.testclient import TestClient

from server import app as service, video
from server.captions import compose, wrap
from server.subtitles import CaptionStyle, Cue

FF = imageio_ffmpeg.get_ffmpeg_exe()
MP4 = {"Content-Type":"video/mp4"}


def project():
    cue = Cue(start=80, end=800, zh="试试\n另一行。", ja="こんにちは。\n2 行目です。")
    return dict(id=str(uuid4()), schemaVersion=1, revision=0, name="访谈", selected=0,
                duration=1000, sample=False, cues=[cue.model_dump(mode="json", exclude_none=True)])


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setattr(service,"STORE",tmp_path)
    with TestClient(service.app) as c:
        yield c
    assert not video.jobs
    assert not list((tmp_path/".video").glob("*"))


def movie(tmp_path, dims="448x252"):
    path = tmp_path/"silent.mp4"
    subprocess.run([FF,"-v","error","-nostdin","-f","lavfi","-i","color=c=gray:s="+dims+":d=1:r=25",
                    "-c:v","libx264","-pix_fmt","yuv420p","-y",str(path)],check=True)
    return path.read_bytes()


def prepare(api, bilingual=False):
    r=api.post("/api/video/jobs",params={"bilingual":bilingual},json=project())
    assert r.status_code==200
    return "/api/video/jobs/"+r.json()["id"]


def test_ass_newlines_and_formatting():
    cue=Cue(start=570,end=5592,zh="校对\n字幕",ja=r"日本語{\pos(4,3)}\Nテスト")
    script=compose([cue],True,1080,606)
    assert script.count(",ZH,,")==2 and script.count(",JP,,")==1
    assert r"{\pos(4,3)" not in script and r"\N" not in script
    assert "0:00:00.57,0:00:05.59" in script
    assert ",ZH,," not in compose([cue],False,1080,606)


def test_breaks_japanese_at_punctuation_and_keeps_text():
    line="ここで、ベトナムの方に中国語を教えています。"
    lines=list(wrap(line,10))
    assert len(lines)>1 and ''.join(lines)==line
    assert all(not x.startswith(("。","、")) for x in lines)


@pytest.mark.parametrize("problem",["gap","overlap","beyond"])
def test_preflight_blocks_unusable_cues_only_for_video(api,problem):
    p=project()
    if problem=="gap":
        p["cues"][0]["ja"]=" "
    if problem=="overlap":
        p["cues"].append({**p["cues"][0],"id":str(uuid4()),"start":790,"end":950})
    if problem=="beyond":
        p["cues"][0]["end"]=1100
    r=api.post("/api/video/jobs",json=p)
    assert r.status_code==422 and "第" in r.json()["detail"]
    assert not video.jobs
    if problem!="gap":
        assert api.post("/api/export",json=p).status_code==200


def test_blank_or_bad_source(api):
    for data in [b'',b'broken mp4']:
        url=prepare(api)
        r=api.put(url,content=data,headers=MP4)
        assert r.status_code==422 and "MP4" in r.json()["detail"]
        assert api.get(url+"/file").status_code==404


def test_prepared_job_expires_or_cancels(api):
    url=prepare(api)
    assert api.get(url).json()["phase"]=="pending"
    assert api.get(url+"/file").status_code==409
    assert api.put(url,content=b"not video").status_code==415
    assert api.delete(url).status_code==200
    assert api.get(url).status_code==404


def test_bad_origin_blocked(api):
    r=api.post("/api/video/jobs",json=project(),headers={"Origin":"https://example.net"})
    assert r.status_code==403 and not video.jobs


def test_preview_uses_caption_engine_and_can_fall_back(api,monkeypatch):
    path="/api/video/preview?width=720&height=1280"
    p=project()
    a=api.post(path,json=p["cues"][0])
    b=api.post(path+"&bilingual=true",json=p["cues"][0])
    assert a.content.startswith(b"\x89PNG") and b.content.startswith(b"\x89PNG")
    assert a.content!=b.content
    monkeypatch.setattr(imageio_ffmpeg,"get_ffmpeg_exe",lambda:"no-such-encoder")
    assert api.post(path,json=p["cues"][0]).status_code==503
    assert api.post('/api/export',json=p).status_code==200


@pytest.mark.parametrize("dims,bi",[("448x252",False),("252x448",True)])
def test_actual_silent_video_once_only(api,tmp_path,dims,bi):
    url=prepare(api,bi)
    r=api.put(url,content=movie(tmp_path,dims),headers=MP4)
    assert r.status_code==200
    info=r.json()
    assert info["size"]>0 and info["audio"]=="none"
    assert f'{info["width"]}x{info["height"]}'==dims
    assert api.get(url).json()["phase"]=="ready"
    assert api.put(url,content=b"test",headers=MP4).status_code==409
    r=api.get(url+"/file")
    assert r.headers["content-type"]=="video/mp4"
    assert r.headers["content-disposition"].endswith(".ja-zh.mp4" if bi else ".ja.mp4")
    assert r.content[4:8]==b"ftyp" and len(r.content)==info["size"]
    assert api.get(url+"/file").status_code==404
    # Decode all output frames. Only the interval from 80 to 800 ms should contain captions.
    data=subprocess.check_output([FF,"-v","error","-i","pipe:0","-f","rawvideo","-pix_fmt","gray","-"],input=r.content)
    frame=int(dims.split("x")[0])*int(dims.split("x")[1])
    assert len(data)==frame*25
    assert min(data[:frame])>85 and min(data[frame*10:frame*11])<55 and min(data[-frame:])>85


def test_spoofed_duration_is_checked_against_source(api,tmp_path):
    p=project()
    p["cues"][0]["end"]=1800
    p["duration"]=2000
    url="/api/video/jobs/"+api.post("/api/video/jobs",json=p).json()["id"]
    result=api.put(url,content=movie(tmp_path),headers=MP4)
    assert result.status_code==422 and "超出" in result.json()["detail"]


def test_startup_cleanup_only_known_files(tmp_path):
    old=tmp_path/"render-abcd1234"
    old.mkdir()
    for name in ("input.mp4","result.mp4","captions.ass","other.mp4"):
        (old/name).touch()
    video.cleanup(tmp_path)
    assert list(old.iterdir())==[old/"other.mp4"]


def test_long_multiline_flags_specific_cue_before_render(api,tmp_path):
    p=project()
    p["cues"][0]["ja"]="\n".join(["長い字幕です。"]*12)
    url="/api/video/jobs/"+api.post("/api/video/jobs",json=p).json()["id"]
    result=api.put(url,content=movie(tmp_path),headers=MP4)
    assert result.status_code==422
    assert "第 1 句" in result.json()["detail"] and "缩短" in result.json()["detail"]
    assert api.post("/api/export",json=p).status_code==200


def test_discard_unclaimed_result_deletes_media(api,tmp_path):
    url=prepare(api)
    r=api.put(url,content=movie(tmp_path),headers=MP4)
    assert r.status_code==200 and len(list((tmp_path/".video").glob("*/result.mp4")))==1
    assert api.delete(url).status_code==200
    assert not list((tmp_path/".video").iterdir())
    assert api.get(url+"/file").status_code==404


def test_probe_preserves_aac_and_converts_other_audio():
    base=(b"Duration: 00:00:13.21, start: 0\n"
          b"[Parsed_showinfo_0] n: 0 pts: 0 sar:1/1 s:720x1280 i:P\n"
          b"  Stream #0:1[0x2](zho): Audio: ")
    assert video.probe(base+b"aac (LC)")== (720,1280,13210,"copy")
    assert video.probe(base+b"mp3, 44100 Hz")== (720,1280,13210,"aac")

def test_custom_styling_used_by_preview_and_job(api):
    p = project()
    cue = p["cues"][0]
    style = dict(color="#ffdc66", position="top", size=110, outline=2, background=False)
    name = "/api/video/preview?width=768&height=432"
    base = api.post(name, json=cue)
    edited = api.post(name, json={**cue, "captionStyle": style})
    assert edited.status_code == 200 and edited.content != base.content
    settings = CaptionStyle(**style)
    script = compose([Cue(**cue)], True, 768, 432, settings=settings)
    assert ",Box,," not in script and r"\1c&H66dcff&\bord3.30" in script
    job = api.post("/api/video/jobs", json={**p, "captionStyle":style})
    assert job.status_code == 200
    assert next(iter(video.jobs.values())).settings == settings
    api.delete("/api/video/jobs/"+job.json()["id"])


@pytest.mark.parametrize("invalid", [dict(size=180), dict(outline=-1), dict(color="#ffaa00}"), dict(position="left")])
def test_invalid_style_rejected(api, invalid):
    p = {**project(), "captionStyle":invalid}
    assert api.post("/api/video/jobs", json=p).status_code == 422
    assert not video.jobs
