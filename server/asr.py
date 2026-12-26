"""One streaming loopback upload, one disposable decoder, no cloud requests."""
import asyncio
from dataclasses import dataclass
from datetime import datetime, timezone
from importlib.util import find_spec
import json
from pathlib import Path
import re
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import perf_counter
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from .asr_weights import BASE, FILES, MODELS, verified
from .subtitles import Cue, Recognition

router = APIRouter(prefix="/api/asr")
MODEL_NAME = "SenseVoiceSmall · INT8"
INSTALL = "请双击「安装本地转写.cmd」后重新打开导入窗口，或改用中文 SRT。"
RETRY = "请更换视频或导入中文 SRT。"


@dataclass
class Job:
    id: UUID
    phase: str = "reading"
    percent: int = 0
    count: int = 0
    canceled: bool = False


active: Job | None = None


def cleanup(root: Path):
    """Only remove our known scratch files. Never walk unrelated folders."""
    if not root.is_dir() or root.is_symlink():
        return
    for folder in root.glob("task-*"):
        if not re.fullmatch(r"task-[a-z0-9_]{8}", folder.name) or not folder.is_dir():
            continue
        try:
            if folder.resolve().parent != root.resolve() or folder.is_symlink():
                continue
            for name in ("input.mp4", "audio.wav"):
                (folder / name).unlink(missing_ok=True)
            folder.rmdir()
        except OSError:
            continue


def requirements():
    try:
        if any(find_spec(name) is None for name in ("numpy", "sherpa_onnx", "imageio_ffmpeg")):
            return None, "转写组件未安装。" + INSTALL
        import imageio_ffmpeg
        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if not all(verified(MODELS / name, size, checksum)
                   for name, (_, size, checksum) in FILES.items()):
            return None, "本机模型缺失或校验失败。" + INSTALL
        return exe, ""
    except (ImportError, OSError, RuntimeError):
        return None, "无法加载音频组件。" + INSTALL


@router.get("/status")
def status():
    exe, reason = requirements()
    return dict(ready=bool(exe), reason=reason, model=MODEL_NAME, device="CPU")


@router.get("/jobs/{key}")
async def progress(key: UUID):
    if not active or key != active.id:
        raise HTTPException(404, "任务尚未开始或已结束。")
    return dict(phase=active.phase, percent=active.percent, count=active.count)


@router.delete("/jobs/{key}")
async def cancel(key: UUID):
    if active and key == active.id:
        active.canceled = True
        for _ in range(100):
            if not active or key != active.id:
                break
            await asyncio.sleep(.04)
    return {"ok": True}


def collect(proc, job, decoding):
    if not decoding:
        return proc.communicate()[1]
    result = None
    with proc.stdout:
        for line in proc.stdout:
            data = json.loads(line)
            if "percent" in data:
                job.phase = "recognizing"
                job.percent, job.count = data["percent"], data["count"]
            else:
                result = data
    proc.wait()
    return result


async def run(cmd, request, job, decoding=False):
    proc = subprocess.Popen(cmd, cwd=BASE, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE if decoding else subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL if decoding else subprocess.PIPE,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    reader = asyncio.create_task(asyncio.to_thread(collect, proc, job, decoding))
    try:
        while not reader.done():
            if job.canceled or await request.is_disconnected():
                raise HTTPException(409, "已取消本地转写。")
            await asyncio.wait([reader], timeout=.12)
        data = reader.result()
        if job.canceled:
            raise HTTPException(409, "已取消本地转写。")
        if proc.returncode and not decoding:
            if b"matches no streams" in data.lower():
                raise HTTPException(422, "视频没有音轨。" + RETRY)
            if b"no space left" in data.lower():
                raise HTTPException(507, "磁盘空间不足，请清理空间后重试。")
            raise HTTPException(422, "音轨解码失败，请检查 MP4 是否完整或导入中文 SRT。")
        if decoding and (proc.returncode or not data):
            raise HTTPException(503, "本地模型运行失败。" + INSTALL)
        return data
    finally:
        if proc.poll() is None:
            proc.kill()
            await asyncio.to_thread(proc.wait)
        if not reader.done():
            await asyncio.gather(reader, return_exceptions=True)


def elapsed(start):
    return round((perf_counter() - start) * 1000)


async def process(request, job, exe, folder):
    start = perf_counter()
    video = folder / "input.mp4"
    wav = folder / "audio.wav"
    size = int(request.headers.get("content-length", "0"))
    with video.open("wb") as out:
        async for chunk in request.stream():
            if job.canceled:
                raise HTTPException(409, "已取消本地转写。")
            if chunk:
                await run_in_threadpool(out.write, chunk)
            if size:
                job.percent = min(100, out.tell() * 100 // size)
        if not out.tell():
            raise HTTPException(422, "视频文件为空。" + RETRY)
    job.phase, job.percent = "extracting", 0
    extract = perf_counter()
    await run([exe, "-nostdin", "-loglevel", "error", "-xerror", "-protocol_whitelist", "file",
               "-f", "mov", "-enable_drefs", "0", "-i", str(video), "-map", "0:a:0", "-vn",
               "-af", "aresample=16000:async=1:first_pts=0", "-ac", "1", "-ar", "16000",
               "-c:a", "pcm_s16le", str(wav)], request, job)
    extract_ms = elapsed(extract)
    video.unlink()
    job.phase = "loading"
    result = await run([sys.executable, "-m", "server.recognize", str(wav)], request, job, True)
    if not result["cues"]:
        raise HTTPException(422, "没有识别到可用的人声，请检查是否静音或导入中文 SRT。")
    cues = [Cue(**item, original=item).model_dump(mode="json", exclude_none=True)
            for item in result.pop("cues")]
    phrases = result.pop("phrases", [])
    meta = Recognition(**result, model=MODEL_NAME, device="CPU", extractMs=extract_ms,
                       totalMs=elapsed(start), at=datetime.now(timezone.utc).isoformat())
    return dict(asr=meta, cues=cues, phrases=phrases)


@router.post("/jobs/{key}")
async def transcribe(key: UUID, request: Request):
    global active
    if request.headers.get("content-type", "").lower() != "video/mp4":
        raise HTTPException(415, "请选择 MP4 视频。")
    exe, reason = await run_in_threadpool(requirements)
    if not exe:
        raise HTTPException(503, reason)
    if active and active.canceled:
        for _ in range(100):
            if not active or not active.canceled:
                break
            await asyncio.sleep(.04)
    if active:
        raise HTTPException(409, "已有转写任务在运行，请稍后重试。")
    active = job = Job(key)
    try:
        root = request.app.state.asr_dir
        root.mkdir(exist_ok=True, parents=True)
        with TemporaryDirectory(prefix="task-", dir=root) as folder:
            return await process(request, job, exe, Path(folder).resolve())
    except ClientDisconnect as exc:
        raise HTTPException(409, "已取消本地转写。") from exc
    except OSError as exc:
        raise HTTPException(507, "本地处理失败，请检查磁盘空间、目录权限和转写组件。") from exc
    except (ValueError, KeyError) as exc:
        raise HTTPException(422, "识别结果无效。" + RETRY) from exc
    finally:
        active = None
