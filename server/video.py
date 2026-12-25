"""Local MP4 export. Jobs hold a caption snapshot, never a user-supplied path."""
import asyncio
from dataclasses import dataclass, field
from pathlib import Path
import re
import subprocess
import tempfile
from time import perf_counter
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from .captions import check_intervals, compose
from .subtitles import CaptionStyle, Cue, Project, render_srt

router = APIRouter(prefix="/api/video")
FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0)
INSTALL = "未能加载视频合成组件，请重启译帧以检查依赖，或改为导出 SRT。"
DECODE = "无法读取选定视频，请重新关联可播放的 MP4。"
BASE_ARGS = ["-hide_banner", "-nostdin", "-nostats", "-y"]
INPUT = ["-protocol_whitelist", "file", "-f", "mov", "-enable_drefs", "0", "-i", "input.mp4"]


def ffmpeg():
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except (OSError, RuntimeError, ImportError) as exc:
        raise HTTPException(503, INSTALL) from exc


def cleanup(root: Path):
    if not root.is_dir() or root.is_symlink():
        return
    for d in root.glob("render-*"):
        if not re.fullmatch(r"render-[a-z0-9_]{8}", d.name):
            continue
        try:
            if d.is_symlink() or d.resolve().parent != root.resolve():
                continue
            for name in ("input.mp4", "captions.ass", "result.mp4"):
                (d / name).unlink(missing_ok=True)
            d.rmdir()
        except OSError:
            continue


def caption_file(folder, *args, **kwargs):
    try:
        captions = compose(*args, **kwargs)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    (folder / "captions.ass").write_text(captions, encoding="utf-8-sig")


def check_log(log):
    if b"No space left" in log:
        raise HTTPException(507, "磁盘空间不足，请清理空间后重试。")
    if b"failed to find any fallback" in log or b"Glyph 0x" in log and b"not found" in log and b"fontselect: failed" in log:
        raise HTTPException(422, "缺少显示某些字符的字体，请安装中日文字体或替换特殊符号。")


class PreviewCue(Cue):
    captionStyle: CaptionStyle | None = None


@router.post("/preview")
def preview(request: Request, cue: PreviewCue, width: int = Query(gt=0), height: int = Query(gt=0),
            bilingual: bool = False):
    """Render only a transparent caption layer. The browser keeps the preview frame."""
    root = request.app.state.video_dir
    try:
        root.mkdir(exist_ok=True, parents=True)
        with tempfile.TemporaryDirectory(prefix="render-", dir=root) as path:
            caption_file(Path(path), [cue], bilingual, width, height, preview=True, settings=cue.captionStyle)
            factor = min(1080/width, 1440/height, 1)
            w, h = max(2, round(width*factor)), max(2, round(height*factor))
            cmd = [ffmpeg(), *BASE_ARGS, "-f", "lavfi", "-i",
                   f"color=c=black@0:s={w}x{h}:d=0.1,format=rgba",
                   "-vf", "ass=captions.ass:alpha=1", "-frames:v", "1", "-c:v", "png",
                   "-f", "image2pipe", "pipe:1"]
            res = subprocess.run(cmd, cwd=path, capture_output=True, creationflags=FLAGS, timeout=12)
            check_log(res.stderr)
            if res.returncode or not res.stdout:
                raise HTTPException(503, INSTALL)
            return Response(res.stdout, media_type="image/png")
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise HTTPException(503, INSTALL) from exc


@dataclass
class Job:
    cues: list[Cue]
    bilingual: bool
    name: str
    settings: CaptionStyle | None = None
    id: UUID = field(default_factory=uuid4)
    phase: str = "pending"
    percent: int = 0
    canceled: bool = False
    timer: asyncio.TimerHandle | None = None
    temp: tempfile.TemporaryDirectory | None = None

    def expire(self, seconds):
        self.timer = asyncio.get_running_loop().call_later(seconds, self.discard)

    def discard(self):
        if self.timer:
            self.timer.cancel()
        jobs.pop(self.id, None)
        if self.temp:
            try:
                self.temp.cleanup()
            except OSError:
                pass  # Startup retries removal of known files only.


jobs: dict[UUID, Job] = {}
RUNNING = {"reading", "checking", "encoding"}


def shutdown():
    for job in list(jobs.values()):
        job.discard()


def lookup(key):
    if key not in jobs:
        raise HTTPException(404, "导出任务已结束或过期，请重新导出。")
    return jobs[key]


@router.post("/jobs")
async def prepare(project: Project, bilingual: bool = False):
    if any(j.phase in RUNNING for j in jobs.values()):
        raise HTTPException(409, "本机正在合成另一条视频，请稍后重试。")
    if len(jobs) >= 12:
        raise HTTPException(429, "有多个导出任务待处理，请完成下载后再试。")
    try:
        render_srt(project, bilingual)
        if project.duration:
            check_intervals(project.cues, project.duration)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', '_', project.name).strip(' .')[:68] or "FrameLingo"
    job = Job(project.cues, bilingual, name + (".ja-zh.mp4" if bilingual else ".ja.mp4"), project.captionStyle)
    jobs[job.id] = job
    job.expire(120)
    return {"id": job.id, "name": job.name}


@router.get("/jobs/{key}")
async def status(key: UUID):
    job = lookup(key)
    return dict(phase=job.phase, percent=job.percent)


@router.delete("/jobs/{key}")
async def cancel(key: UUID):
    job = jobs.get(key)
    if job:
        if job.phase in RUNNING:
            job.canceled = True
            for _ in range(100):
                if key not in jobs:
                    break
                await asyncio.sleep(.04)
        elif job.phase != "downloading":
            job.discard()
    return {"ok": True}


def drain(proc, job, duration):
    # Progress and diagnostic lines are consumed together. No user text goes into logs.
    log = bytearray()
    with proc.stdout:
        for line in proc.stdout:
            if duration and line.startswith(b"out_time_us="):
                tick = line[12:].strip()
                if tick.isdigit():
                    job.percent = min(99, int(tick)//(duration*10))
            if len(log) < 131072 or b"No space left" in line or b"failed to find any fallback" in line:
                log.extend(line)
    proc.wait()
    return bytes(log)


async def run(job, request, args, duration=0):
    proc = subprocess.Popen([ffmpeg(), *BASE_ARGS, *args], cwd=job.temp.name, creationflags=FLAGS,
                            stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    reader = asyncio.create_task(asyncio.to_thread(drain, proc, job, duration))
    try:
        while not reader.done():
            if job.canceled or await request.is_disconnected():
                raise HTTPException(409, "视频导出已取消。")
            await asyncio.wait([reader], timeout=.12)
        log = reader.result()
        if job.canceled:
            raise HTTPException(409, "视频导出已取消。")
        check_log(log)
        if proc.returncode:
            msg = "视频合成失败，请检查原片编码和磁盘空间，或改为导出 SRT。" if duration else DECODE
            raise HTTPException(422, msg)
        return log
    finally:
        if proc.poll() is None:
            proc.kill()
            await asyncio.to_thread(proc.wait)
        if not reader.done():
            await asyncio.gather(reader, return_exceptions=True)


def probe(log):
    dims = re.search(rb"Parsed_showinfo[^\n]*? sar:(\d+)/(\d+) s:(\d+)x(\d+)", log)
    clock = re.search(rb"Duration: (\d+):(\d+):(\d+)\.(\d\d)", log)
    if not dims or not clock:
        raise HTTPException(422, DECODE)
    num, den, w, h = map(int, dims.groups())
    if num and den:
        w = round(w*num/den)
    hours, minutes, seconds, fraction = map(int, clock.groups())
    duration = ((hours*60+minutes)*60+seconds)*1000+fraction*10
    if not duration or not w or not h:
        raise HTTPException(422, DECODE)
    audio = re.search(rb"Stream #0:\d+[^\n]*?: Audio: (\w+)", log)
    codec = "copy" if audio and audio[1] == b"aac" else "aac" if audio else "none"
    return w, h, duration, codec


async def encode(request, job):
    folder = Path(job.temp.name)
    size = int(request.headers.get("content-length", 0))
    source = folder / "input.mp4"
    with source.open("wb") as f:
        async for chunk in request.stream():
            if job.canceled:
                raise HTTPException(409, "视频导出已取消。")
            if chunk:
                await run_in_threadpool(f.write, chunk)
            if size:
                job.percent = min(100, f.tell()*100//size)
        if not f.tell():
            raise HTTPException(422, DECODE)
    job.phase, job.percent = "checking", 0
    info = await run(job, request, ["-xerror", *INPUT, "-map", "0:V:0", "-frames:v", "1",
                                   "-an", "-vf", "showinfo", "-f", "null", "-"])
    w, h, duration, codec = probe(info)
    check_intervals(job.cues, duration+5)  # FFmpeg's display duration is rounded to centiseconds.
    await run_in_threadpool(caption_file, folder, job.cues, job.bilingual, w, h, settings=job.settings)
    job.phase = "encoding"
    audio_args = ["-c:a", "copy"] if codec == "copy" else ["-c:a", "aac", "-b:a", "192k"] if codec == "aac" else ["-an"]
    await run(job, request, ["-xerror", "-stats_period", "0.25", "-progress", "pipe:1", *INPUT,
              "-map", "0:V:0", "-map", "0:a:0?", "-map_metadata", "0", "-vf",
              "pad=ceil(iw/2)*2:ceil(ih/2)*2,ass=captions.ass", "-fps_mode", "passthrough",
              "-c:v", "libx264", "-threads", "6", "-preset", "veryfast", "-crf", "17",
              "-pix_fmt", "yuv420p", *audio_args, "-movflags", "+faststart", "result.mp4"], duration)
    source.unlink()
    (folder / "captions.ass").unlink()
    return dict(size=(folder / "result.mp4").stat().st_size, audio=codec, width=w, height=h)


@router.put("/jobs/{key}")
async def upload(key: UUID, request: Request):
    job = lookup(key)
    if job.phase != "pending" or any(j.phase in RUNNING for j in jobs.values()):
        raise HTTPException(409, "已有视频在导出，请稍后重试。")
    if request.headers.get("content-type") != "video/mp4":
        raise HTTPException(415, "请选择 MP4 视频。")
    job.timer.cancel()
    job.phase = "reading"
    start = perf_counter()
    try:
        root = request.app.state.video_dir
        root.mkdir(exist_ok=True, parents=True)
        job.temp = tempfile.TemporaryDirectory(prefix="render-", dir=root.resolve())
        result = await encode(request, job)
        job.phase, job.percent = "ready", 100
        job.expire(300)
        return dict(**result, ms=round((perf_counter()-start)*1000))
    except ClientDisconnect as e:
        raise HTTPException(409, "视频导出已取消。") from e
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    except OSError as e:
        raise HTTPException(507, "无法写入临时文件，请检查磁盘空间和权限。") from e
    finally:
        if job.phase != "ready":
            job.discard()


class Download(FileResponse):
    def __init__(self, job):
        self.job = job
        super().__init__(Path(job.temp.name) / "result.mp4", filename=job.name, media_type="video/mp4")

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.job.discard()


@router.get("/jobs/{key}/file")
async def download(key: UUID):
    job = lookup(key)
    if job.phase != "ready":
        raise HTTPException(409, "视频尚未就绪或已开始下载。")
    job.timer.cancel()
    job.phase = "downloading"
    return Download(job)
