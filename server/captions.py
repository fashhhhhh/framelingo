"""ASS layout shared by MP4 encoding and the current-cue preview."""
import math
import re
import unicodedata

from .subtitles import CaptionStyle, Cue

HEADER = """[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: {height}
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: JP,Meiryo,46,&H00FFFFFF,&H00FFFFFF,&H170B0907,&H95000000,-1,0,0,0,100,100,0,0,1,1.6,0.9,5,0,0,0,1
Style: ZH,Microsoft YaHei,30,&H00D8EEE1,&H00FFFFFF,&H180A0907,&H95000000,0,0,0,0,100,100,0.3,0,1,1.35,0.6,5,0,0,0,1
Style: Box,Arial,10,&H50120E0A,&H00000000,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""


def stamp(t: int):
    # ASS uses centiseconds. t has already been rounded for both adjacent cues.
    return f"{t//360000}:{t//6000%60:02}:{t//100%60:02}.{t%100:02}"


def escape(text: str):
    # Prevent literal \N, \h and override tags in user text from becoming ASS commands.
    return text.replace("\\", "\\\u2060").replace("{", r"\{").replace("}", r"\}")


def cell(ch: str):
    if unicodedata.combining(ch):
        return 0
    if ch in "MW@%&wm":
        return 1
    return .66 if unicodedata.east_asian_width(ch) in ("H", "Na") else 1


def wrap(text: str, limit: float):
    """Keep explicit line breaks. Balance long lines around punctuation or word breaks."""
    for line in text.split("\n"):
        line = line.strip().expandtabs(2)
        total = sum(map(cell, line))
        while total > limit + .001:
            goal = total / math.ceil(total / limit)
            options = []
            size = 0
            for i, ch in enumerate(line[:-1], 1):
                size += cell(ch)
                if size > limit:
                    break
                after = line[i]
                cost = abs(size-goal)
                if after in "，。、；：！？）》】」』…,.!?)]" or ch in "（《【「『([" or unicodedata.combining(after):
                    cost += limit
                if ch.isascii() and after.isascii() and ch.isalnum() and after.isalnum():
                    cost += 5
                if ch in " ，。、；：！？,.":
                    cost -= 3
                options.append((cost, i, size))
            _, cut, used = min(options)
            yield line[:cut].rstrip()
            line = line[cut:]
            total -= used
            if line.startswith(" "):
                total -= cell(" ")*(len(line)-len(line.lstrip(" ")))
                line = line.lstrip(" ")
        if line:
            yield line


def background(w, h):
    return (f"m 10 0 l {w-10} 0 b {w-4} 0 {w} 4 {w} 10 l {w} {h-10} "
            f"b {w} {h-4} {w-4} {h} {w-10} {h} l 10 {h} b 4 {h} 0 {h-4} 0 {h-10} "
            "l 0 10 b 0 4 4 0 10 0")


def layout(cue, bi, h, number, settings):
    scale = min(1.30, max(.55, h / 550), max(1, h / 1080)) * settings.size / 100
    lines = []
    width = 235
    height = 0
    for tag, value, glyph, step in (("JP", cue.ja, 34, 45), ("ZH", cue.zh if bi else "", 26, 34)):
        if re.search(r"[\x00-\x08\x0b-\x1f]", value):
            raise ValueError(f"第 {number} 句含不可显示的控制符，请先修正。")
        for line in wrap(value, 930/(glyph * scale)):
            size = round(step * scale)
            lines.append((tag, escape(line), height + size//2))
            height += size
            width = max(width, sum(map(cell, line))*glyph*scale)
    if height > h * .55:
        raise ValueError(f"第 {number} 句占用画面过多，请调小字号、缩短或拆分字幕。")
    w = 2 * math.ceil(width / 2) + 42
    margin = round(h * (.11 if h>1080 else .06))
    y = {"bottom": h-margin-height-16, "middle": (h-height-16)//2, "top": margin}[settings.position]
    if settings.background:
        yield "Box", r"{\pos(%d,%d)\p1}" % (540-w//2, y) + background(w, height + 16)
    rgb = settings.color
    bgr = rgb[5:7]+rgb[3:5]+rgb[1:3]
    effects = r"\1c&H%s&\bord%.2f\shad0" % (bgr, 1.5*settings.outline*scale)
    for tag, text, offset in lines:
        pct = round(100*scale)
        yield tag, r"{\pos(540,%d)\fscx%d\fscy%d%s}" % (y + 8 + offset, pct, pct, effects) + text


def check_intervals(cues: list[Cue], duration: int):
    last = 0
    for i,c in enumerate(cues,1):
        if c.start < last:
            raise ValueError(f"第 {i} 句与前一句重叠，请调整时间后再导出视频。")
        if c.end > duration:
            raise ValueError(f"第 {i} 句超出原片时长，请核对原片或调整时间。")
        last = c.end


def compose(cues: list[Cue], bi: bool, width: int, height: int, preview=False, settings: CaptionStyle | None = None):
    settings = settings or CaptionStyle()
    h = round(1080 * height / width)
    if not 100 <= h <= 12000:
        raise ValueError("视频宽高比异常，请检查原片。")
    parts = [HEADER.format(height=h)]
    for i,cue in enumerate(cues,1):
        start = 0 if preview else (cue.start+5)//10
        end = 100 if preview else max(start+1, (cue.end+5)//10)
        for style, drawing in layout(cue, bi, h, i, settings):
            layer = 0 if style == "Box" else 1
            parts.append(f"Dialogue: {layer},{stamp(start)},{stamp(end)},{style},,0,0,0,,{drawing}\n")
    return "".join(parts)
