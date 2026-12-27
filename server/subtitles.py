import re
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field, model_validator

MAX_TIME = 359_999_999
CLOCK = r"(\d{2}):([0-5]\d):([0-5]\d)[,.](\d{3})"
TIMING = re.compile(rf"{CLOCK}\s*-->\s*{CLOCK}", re.ASCII)


class Record(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Term(Record):
    zh: str
    ja: str
    variants: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_words(self):
        if any(not word.strip() or word.strip() != word for word in [self.zh, self.ja, *self.variants]):
            raise ValueError("术语不能为空，首尾不能有空格")
        return self


class Preferences(Record):
    tone: Literal["polite", "plain"] = "polite"
    terms: list[Term] = Field(default_factory=list)

    @model_validator(mode="after")
    def validate_terms(self):
        if len({t.zh for t in self.terms}) != len(self.terms):
            raise ValueError("同一个中文词只能设置一个首选译名")
        return self


class Attribution(Record):
    runId: UUID
    model: str
    strategy: Literal["A", "B", "agent"]
    contextIds: list[UUID] | None = None
    prompt: str
    stale: list[Literal["context", "terms", "tone"]] = Field(default_factory=list)


class Attempt(Record):
    runId: UUID
    cueId: UUID
    partnerId: UUID | None = None
    at: str
    model: str
    provider: str
    strategy: Literal["A", "B"]
    prompt: str
    state: Literal["running", "filled", "candidate", "accepted", "declined", "failed", "canceled", "stale", "interrupted"]
    reason: str = ""
    ms: int = Field(ge=0)
    inputTokens: int | None = Field(default=None, ge=0)
    outputTokens: int | None = Field(default=None, ge=0)
    estimatedCny: float | None = Field(default=None, ge=0, allow_inf_nan=False)


class Transcript(Record):
    start: int = Field(ge=0, le=MAX_TIME)
    end: int = Field(ge=1, le=MAX_TIME)
    zh: str = Field(min_length=1)
    rawZh: str | None = Field(default=None, min_length=1)


class Recognition(Record):
    at: str
    engine: str
    model: str
    device: str
    audioMs: int = Field(gt=0)
    extractMs: int = Field(ge=0)
    loadMs: int = Field(ge=0)
    recognitionMs: int = Field(ge=0)
    totalMs: int = Field(ge=0)


class Draft(Record):
    ja: str
    model: str
    runId: UUID


class Segment(Transcript):
    id: UUID


class CaptionStyle(Record):
    size: int = Field(default=100, ge=70, le=140)
    color: str = Field(default="#ffffff", pattern=r"^#[0-9a-fA-F]{6}$")
    position: Literal["top", "middle", "bottom"] = "bottom"
    outline: int = Field(default=1, ge=0, le=3)
    background: bool = True


class ExportSettings(Record):
    video: bool
    bilingual: bool


class Cue(Record):
    id: UUID = Field(default_factory=uuid4)
    start: int = Field(ge=0, le=MAX_TIME)
    end: int = Field(ge=1, le=MAX_TIME)
    zh: str
    ja: str = ""
    locked: bool = False
    confirmed: bool = False
    changed: bool = False
    exception: str = ""
    version: int = Field(default=1, ge=1)
    source: Literal["manual", "sample", "empty", "ai", "rule"] = "empty"
    ai: Attribution | None = None
    original: Transcript | None = None
    draft: Draft | None = None
    reviewReason: str | None = Field(default=None, max_length=64)

    @model_validator(mode="after")
    def valid(self):
        if self.start >= self.end:
            raise ValueError("结束时间必须晚于开始时间")
        if self.confirmed and (not self.zh.strip() or not self.ja.strip()):
            raise ValueError("空字幕不能确认")
        return self


class AgentResult(Record):
    cueId: UUID
    number: int = Field(ge=1)
    version: int = Field(ge=1)
    start: int
    state: Literal["found", "pending", "skipped", "kept", "advice", "applied", "restored", "conflict"]
    reason: str
    check: str | None = None
    before: Cue | None = None
    after: Cue | None = None
    undone: bool | None = None

    @model_validator(mode="after")
    def paired(self):
        if self.state in ("applied", "restored"):
            if not self.before or not self.after or not self.before.id == self.after.id == self.cueId:
                raise ValueError("缺少匹配的改写快照")
            if self.after.version != self.before.version + 1:
                raise ValueError("写后版本不匹配")
        return self


class AgentCall(Record):
    model: str
    provider: str
    ms: int = Field(ge=0)
    outcome: str
    inputTokens: int | None = Field(default=None, ge=0)
    outputTokens: int | None = Field(default=None, ge=0)
    estimatedCny: float | None = Field(default=None, ge=0, allow_inf_nan=False)


class AgentTask(Record):
    id: UUID
    projectId: UUID
    at: str
    kind: Literal["chat", "search", "play", "rewrite", "review", "undo", "clarify"]
    status: Literal["running", "done", "stopped", "question"]
    summary: str
    prompt: str
    steps: list[str]
    rows: list[AgentResult]
    calls: list[AgentCall]
    undoOf: UUID | None = None
    ms: int = Field(ge=0)


class Project(Record):
    schemaVersion: Literal[1]
    id: UUID
    revision: int = Field(ge=0)
    name: str = Field(min_length=1, max_length=160)
    sample: bool
    mediaName: str = ""
    mediaId: UUID | None = None
    duration: int | None = Field(default=None, gt=0)
    selected: int = Field(ge=0)
    cues: list[Cue] = Field(min_length=1)
    preferences: Preferences | None = None
    attempts: list[Attempt] | None = None
    agentTasks: list[AgentTask] | None = None
    asr: Recognition | None = None
    initialSegments: list[Segment] | None = None
    captionStyle: CaptionStyle | None = None
    lastExport: ExportSettings | None = None

    @model_validator(mode="after")
    def valid(self):
        if not self.name.strip() or self.selected >= len(self.cues):
            raise ValueError("项目名或选中行无效")
        if len({cue.id for cue in self.cues}) != len(self.cues):
            raise ValueError("字幕段标识重复")
        if any(a.start > b.start for a, b in zip(self.cues, self.cues[1:])):
            raise ValueError("字幕起点不能倒序")
        return self


def parse_srt(data: bytes):
    try:
        text = data.decode("utf-8-sig").replace("\r\n", "\n").replace("\r", "\n")
    except UnicodeDecodeError as exc:
        raise ValueError("无法识别编码，请将字幕另存为 UTF-8 后重试。") from exc
    if not text.strip():
        raise ValueError("字幕文件为空，请重新选择。")
    if "\x00" in text:
        raise ValueError("请导入 UTF-8 纯文本字幕。")
    numbers = set()
    cues = []
    duplicate = False
    for n, block in enumerate(re.split(r"\n(?:[ \t]*\n)+", text.strip()), 1):
        lines = block.split("\n")
        if not re.fullmatch(r"[0-9]+", lines[0].strip()):
            raise ValueError(f"第 {n} 段缺少数字序号。")
        number = lines[0].strip().lstrip("0") or "0"
        duplicate |= number in numbers
        numbers.add(number)
        match = TIMING.fullmatch(lines[1].strip()) if len(lines) > 1 else None
        if not match:
            raise ValueError(f"第 {n} 段时间码格式错误，请检查时、分、秒和毫秒。")
        h, m, s, ms, h2, m2, s2, ms2 = map(int, match.groups())
        start = ((h * 60 + m) * 60 + s) * 1000 + ms
        end = ((h2 * 60 + m2) * 60 + s2) * 1000 + ms2
        if end <= start:
            raise ValueError(f"第 {n} 段结束时间必须晚于开始时间。")
        if cues and start < cues[-1].start:
            raise ValueError(f"第 {n} 段起点早于上一段，请检查顺序。")
        content = "\n".join(lines[2:])
        if not content.strip():
            raise ValueError(f"第 {n} 段没有字幕内容。")
        if any("-->" in line for line in lines[2:]):
            raise ValueError(f"第 {n} 段内有多余时间行或箭头，请检查段间空行。")
        cues.append(Cue(zh=content, start=start, end=end))
    return {"cues": cues, "duplicate": duplicate}


def clock(ms: int):
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"


def render_srt(project: Project, bilingual: bool):
    blocks = []
    for i, cue in enumerate(project.cues, 1):
        fields = [cue.ja] + ([cue.zh] if bilingual else [])
        for value in (cue.zh, cue.ja):
            if not value.strip() or any(not line.strip() for line in value.split("\n")):
                raise ValueError(f"第 {i} 段存在空白行或缺少字幕，请修改后重试。")
            if "\r" in value or "\x00" in value or "-->" in value:
                raise ValueError(f"第 {i} 段存在非法控制字符或时间分隔符。")
        blocks.append("\n".join([str(i), f"{clock(cue.start)} --> {clock(cue.end)}", *fields]))
    return ("\n\n".join(blocks) + "\n\n").encode("utf-8")
