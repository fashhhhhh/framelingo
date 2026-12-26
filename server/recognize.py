"""Single-use offline worker. The parent owns the files and can stop this process."""
import json
import re
import sys
import wave
from pathlib import Path
from time import perf_counter

RATE = 16000
CHUNK = 512


def emit(**data):
    print(json.dumps(data, ensure_ascii=True), flush=True)


def elapsed(begin):
    return round((perf_counter() - begin) * 1000)


def split_result(text, tokens, timestamps, offset, start, end):
    """Split only at observed token boundaries. Keep the VAD interval on alignment failure."""
    text = text.strip()
    if not re.search(r"\w", text) or end <= start:
        return []
    fallback = [dict(start=start, end=end, zh=text)]
    parts = [t.replace("▁", " ").replace("@@", "") for t in tokens]
    if (not parts or len(parts) != len(timestamps)
            or "".join(parts).strip() != text or timestamps != sorted(timestamps)):
        return fallback
    result = []
    first = 0
    for i in range(1, len(parts)):
        t = offset + round(timestamps[i] * 1000) - 90
        if t < start + 750 or t > end - 650:
            continue
        sentence = "".join(parts[first:i]).strip()
        comma = (sentence.endswith(("，", "、", ",", "："))
                 and (len(sentence) >= 10 or (len(sentence) >= 6 and end - t >= 1200
                      and len("".join(parts[first:]).strip()) > 24)))
        punctuation = sentence.endswith(("。", "！", "？", "!", "?", "；")) or comma
        # Allow a short tail to finish the word or reach the next punctuation mark.
        long_phrase = ((t - start > 5700 or len(sentence) >= 24)
                       and end - t >= 1200
                       and not re.search(r"[。！？!?；，、,：]", "".join(parts[i:i+3])))
        if punctuation or long_phrase:
            if (not re.search(r"\w", sentence) or not re.search(r"\w", parts[i])
                    or (parts[i-1][-1:].isascii() and parts[i-1][-1:].isalnum()
                        and parts[i][:1].isascii() and parts[i][:1].isalnum())):
                continue
            result.append(dict(start=start, end=t, zh=sentence))
            first, start = i, t
    result.append(dict(start=start, end=end, zh="".join(parts[first:]).strip()))
    return result


def recognize(path):
    begin = perf_counter()
    import numpy as np
    import sherpa_onnx as sherpa

    cfg = sherpa.VadModelConfig()
    cfg.silero_vad.model = "silero_vad.onnx"
    cfg.silero_vad.min_silence_duration = 0.55
    cfg.silero_vad.max_speech_duration = 16
    cfg.silero_vad.min_speech_duration = 0.2
    vad = sherpa.VoiceActivityDetector(cfg, buffer_size_in_seconds=60)
    model = sherpa.OfflineRecognizer.from_sense_voice(
        model="model.int8.onnx", tokens="tokens.txt", language="zh",
        provider="cpu", num_threads=4, use_itn=True)
    load_ms = elapsed(begin)
    begin = perf_counter()
    cues = []
    phrases = []
    with wave.open(str(path), "rb") as audio:
        frames = audio.getnframes()
        duration = round(frames * 1000 / RATE)
        last = -1
        for pos in range(0, frames, CHUNK):
            audio.setpos(pos)
            buf = audio.readframes(CHUNK)
            if not buf:
                raise ValueError("truncated audio")
            vad.accept_waveform(np.frombuffer(buf, "<i2").astype(np.float32) / 32768)
            if pos + CHUNK >= frames:
                vad.flush()
            while not vad.empty():
                speech = vad.front
                left = max(0, speech.start - int(RATE * .19))
                right = min(frames, speech.start + len(speech.samples) + int(RATE * .22))
                vad.pop()
                if right <= left:
                    continue
                audio.setpos(left)
                samples = np.frombuffer(audio.readframes(right-left), "<i2").astype(np.float32) / 32768
                stream = model.create_stream()
                stream.accept_waveform(RATE, samples)
                model.decode_stream(stream)
                r = stream.result
                offset = round(left * 1000 / RATE)
                start = max(cues[-1]["end"] if cues else 0, offset)
                end = round(right * 1000 / RATE)
                if r.event in ("", "<|Speech|>") and re.search(r"\w", r.text) and end > start:
                    phrases.append(dict(start=start, end=end, text=r.text.strip(), offset=offset,
                                        tokens=r.tokens, timestamps=r.timestamps))
                    cues.extend(split_result(r.text, r.tokens, r.timestamps, offset, start, end))
            percent = (pos + CHUNK) * 100 // frames
            if percent != last:
                last = percent
                emit(percent=min(percent, 100), count=len(cues))
    emit(cues=cues, phrases=phrases, audioMs=duration, loadMs=load_ms, recognitionMs=elapsed(begin),
         engine="sherpa-onnx " + sherpa.__version__)


if __name__ == "__main__":
    # The Windows inference library expects narrow strings for model paths.
    import os
    wav = Path(sys.argv[1]).resolve()
    os.chdir(Path(__file__).resolve().parents[1] / "models/sensevoice")
    recognize(wav)
