"""Make blind review sheets from two *already translated* projects. Never calls a provider."""
import csv
from datetime import datetime, timezone
import json
from pathlib import Path
import random
import secrets
from uuid import uuid4

from server.subtitles import Project, Preferences, clock
from server.translation import matching

ROOT = Path(__file__).resolve().parents[1]
TEMPLATES = ROOT / "records/templates"


def safe(text):
    # Subtitle content is untrusted, including spreadsheet formula prefixes.
    value = str(text)
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@", "＝", "＋", "－", "＠")) else value


def sheet(path, template, rows):
    with (TEMPLATES / template).open(encoding="utf-8-sig", newline="") as src:
        header = next(csv.reader(src))
    with path.open("x", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(header)
        for row in rows:
            writer.writerow([safe(v) for v in row] + [""]*(len(header)-len(row)))


def prepare(a, b, output):
    if a.id == b.id or len(a.cues) != len(b.cues):
        raise ValueError("需要两个独立项目，且字幕段数应完全相同。")
    prefs = b.preferences or Preferences()
    now = datetime.now(timezone.utc)
    seed = secrets.randbits(48)
    rng = random.Random(seed)
    group = uuid4().hex[:10]
    runs = [{r.runId:r for r in project.attempts or []} for project in (a,b)]
    reviews, answers, exclusions = [], [], []
    versions = set()
    for i,(left,right) in enumerate(zip(a.cues,b.cues)):
        if (left.start,left.end,left.zh) != (right.start,right.end,right.zh):
            raise ValueError(f"第 {i+1} 句的中文或时间不一致，未生成表格。")
        pair = []
        for cue, history, expected in [(left,runs[0],"A"),(right,runs[1],"B")]:
            ai = cue.ai
            if not ai or cue.source != "ai" or ai.stale or cue.changed or not cue.ja.strip():
                continue
            if ai.strategy != expected:
                raise ValueError(f"第 {i+1} 句的策略与项目选择不符，请按 A、B 顺序使用策略一致的项目。")
            row = history.get(ai.runId)
            if not row or row.cueId!=cue.id or row.state!="filled" or row.strategy!=expected:
                continue
            versions.add((row.provider,row.model,row.prompt))
            pair.append((cue.ja,row.runId,expected))
        if len(pair)!=2:
            exclusions.append(i+1)
            continue
        rng.shuffle(pair)
        code = f"Q{i+1:04}"
        terms = "、".join(t.zh+" → "+"/".join([t.ja,*t.variants]) for t in matching(left.zh,prefs.terms))
        reviews.append([code,"",clock(left.start),a.cues[i-1].zh if i else "",left.zh,
                        a.cues[i+1].zh if i+1<len(a.cues) else "",
                        "敬体" if prefs.tone=="polite" else "常体",terms,pair[0][0],pair[1][0]])
        answers.append([group,code,group,i+1,pair[0][1],pair[1][1],seed,now.date(),"",
                        f"左 {pair[0][2]}，右 {pair[1][2]}"])
    if not reviews:
        raise ValueError("没有可配对的批量初稿。请检查是否已手改、使用单句候选，或缺少有效译文。")
    if len(versions)!=1:
        raise ValueError("两组的服务主机、模型名或提示词版本不一致，请检查调用记录。")
    folder = output / group
    private = folder / "仅准备方"
    private.mkdir(exist_ok=False,parents=True)
    sheet(folder/"日译盲评.csv","日译盲评.csv",reviews)
    sheet(private/"盲评映射.csv","盲评映射.csv",answers)
    host,model,prompt=versions.pop()
    summary=dict(group=group, created=now.isoformat(), provider=host, model=model, prompt=prompt,
                 projects=[str(a.id),str(b.id)],target=len(a.cues),paired=len(reviews),excluded=exclusions,
                 attempts=[len(p.attempts or []) for p in (a,b)])
    (private/"配对范围.json").write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding="utf-8")
    return folder,summary


def main():
    projects=[]
    print("仅使用本机已保存项目，不发送模型请求。请按 A、B 顺序选择同一素材的两份未手改初稿。")
    for f in sorted((ROOT/"data/projects").glob("*.json"),key=lambda f:-f.stat().st_mtime):
        try:
            p=Project.model_validate_json(f.read_bytes())
        except (OSError, ValueError):
            continue
        strategies=sorted({c.ai.strategy for c in p.cues if c.ai and c.source=="ai"})
        if strategies:
            projects.append(p)
            print(len(projects), "/".join(strategies), p.name, len(p.cues), "句")
    if len(projects)<2:
        print("尚无两份 AI 译稿。可将同一份校正 SRT 导入两次，分别使用 A、B 策略翻译。")
        return

    def choose(text):
        answer=input(text)
        if not answer.isdecimal() or not 1<=int(answer)<=len(projects):
            raise ValueError("项目序号无效。")
        return projects[int(answer)-1]

    try:
        out,summary=prepare(choose("逐句 A 的项目序号 > "),choose("增强 B 的项目序号 > "),ROOT/"data/blind")
    except (ValueError,OSError) as exc:
        print(str(exc))
        return
    print(f"有效配对 {summary['paired']} / {summary['target']}，请另外报告失败和排除项。")
    print(out)
    print("核对素材授权后，仅给评审者日译盲评.csv，映射表请独立保管。")


if __name__=="__main__":
    main()
