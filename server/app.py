import os
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Lock
from typing import Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field, ValidationError
from starlette.middleware.trustedhost import TrustedHostMiddleware

from .subtitles import Project, Record, parse_srt, render_srt
from .translation import router as translation
from . import asr, video

BASE = Path(__file__).resolve().parents[1]
STORE = Path(os.environ.get("FRAMELINGO_DATA", BASE / "data/projects"))


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.asr_dir = STORE / ".asr"
    asr.cleanup(app.state.asr_dir)
    app.state.video_dir = STORE / ".video"
    video.cleanup(app.state.video_dir)
    try:
        yield
    finally:
        video.shutdown()


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"])
write_lock = Lock()


@app.middleware("http")
async def local_only(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin and origin not in {f"http://{request.headers.get('host')}", "http://127.0.0.1:5173"}:
        return JSONResponse({"detail": "仅允许从本机工作台访问。"}, status_code=403)
    if request.url.path.startswith(("/api/translation/", "/api/projects/")) and request.method == "POST":
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            return JSONResponse({"detail": "请使用 JSON 提交翻译请求。"}, status_code=415)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = "default-src 'self'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'"
    return response


@app.get("/api/health")
def health():
    return {"app": "FrameLingo", "schema": 1, "version": "0.5.0"}


@app.post("/api/import")
async def load_srt(request: Request):
    try:
        data = parse_srt(await request.body())
        return {**data, "cues": [cue.model_dump(mode="json", exclude_none=True) for cue in data["cues"]]}
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@app.post("/api/export")
def export(project: Project, bilingual: bool = False):
    try:
        return Response(render_srt(project, bilingual), media_type="application/x-subrip")
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


def project_file(id: UUID, trash: bool = False):
    return (STORE / ".trash" if trash else STORE) / f"{id}.json"


def load_project(id: UUID, trash: bool = False):
    try:
        project = Project.model_validate_json(project_file(id, trash).read_bytes())
        if project.id != id:
            raise ValueError("ID mismatch")
        return project
    except FileNotFoundError as error:
        if not trash and project_file(id, True).exists():
            raise HTTPException(404, "项目已移入回收站，可在项目首页恢复。") from error
        raise HTTPException(404, "未找到这个项目。") from error
    except (OSError, ValueError, ValidationError) as error:
        raise HTTPException(409, "项目损坏、不可读或版本不兼容。已保留原文件。") from error


def summaries(trash: bool):
    result = []
    folder = STORE / ".trash" if trash else STORE
    for file in folder.glob("*.json"):
        try:
            p = load_project(UUID(file.stem), trash)
            result.append(dict(id=p.id, revision=p.revision, name=p.name, sample=p.sample, count=len(p.cues),
                               translated=sum(bool(c.ja.strip()) for c in p.cues),
                               video=bool(p.mediaName or p.sample),
                               duration=p.duration or max(c.end for c in p.cues),
                               confirmed=sum(c.confirmed for c in p.cues), updated=file.stat().st_mtime))
        except (OSError, ValueError, HTTPException):
            result.append(dict(id=file.stem, name="暂时无法读取的项目", error=True, updated=0))
    return sorted(result, key=lambda p: -p["updated"])


@app.get("/api/projects")
def projects():
    with write_lock:
        return summaries(False)


@app.get("/api/trash")
def trash_projects():
    with write_lock:
        return summaries(True)


@app.get("/api/projects/{id}")
def read_project(id: UUID):
    with write_lock:
        return load_project(id).model_dump(mode="json", exclude_none=True)


def write_project(project: Project, target: Path):
    temp = None
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=target.parent, delete=False, suffix=".tmp") as fh:
            temp = Path(fh.name)
            fh.write(project.model_dump_json().encode("utf-8"))
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(temp, target)
    except OSError as error:
        if temp:
            temp.unlink(missing_ok=True)
        raise HTTPException(507, "保存失败，请检查磁盘空间或目录权限。") from error


@app.put("/api/projects/{id}")
def save(id: UUID, project: Project):
    if id != project.id:
        raise HTTPException(400, "项目标识不一致。")
    target = project_file(id)
    with write_lock:
        if project_file(id, True).exists():
            raise HTTPException(409, "项目已移入回收站。请另存副本以保留当前改动。")
        revision = load_project(id).revision if target.exists() else 0
        if revision != project.revision:
            raise HTTPException(409, "另一窗口已修改此项目，或原文件已移动。请另存副本。")
        project.revision += 1
        write_project(project, target)
    return {"revision": project.revision}


class ProjectAction(Record):
    action: Literal["rename", "copy", "trash", "restore", "purge"]
    revision: int = Field(ge=1, strict=True)
    name: str = Field(default="", max_length=160)


@app.post("/api/projects/{id}/manage")
def manage(id: UUID, change: ProjectAction):
    action = change.action
    recycled = action in ("restore", "purge")
    source = project_file(id, recycled)
    other = project_file(id, not recycled)
    with write_lock:
        p = load_project(id, recycled)
        if p.revision != change.revision or other.exists():
            raise HTTPException(409, "项目状态已变化，请刷新列表并重新确认。")
        if action in ("copy", "rename"):
            p.name = change.name.strip()
            if not p.name:
                raise HTTPException(422, "项目名称不能为空。")
            if action == "copy":
                p.id = uuid4()
                p.revision = 0
                p.attempts = []
                p.agentTasks = None
            p.revision += 1
            write_project(p, project_file(p.id))
        else:
            try:
                if action == "purge":
                    source.unlink()
                else:
                    other.parent.mkdir(parents=True, exist_ok=True)
                    if action == "restore":
                        # Advance before moving back so pre-deletion editors cannot overwrite the restored copy.
                        p.revision += 1
                        write_project(p, source)
                    else:
                        os.utime(source, None)
                    os.replace(source, other)
            except OSError as error:
                raise HTTPException(507, "操作失败，项目仍保留在原处。请刷新列表后重试。") from error
        return {"id": p.id, "revision": p.revision}


app.include_router(translation)
app.include_router(asr.router)
app.include_router(video.router)
app.mount("/", StaticFiles(directory=os.environ.get("FRAMELINGO_DIST", BASE / "dist"), html=True, check_dir=False), name="workbench")
