"""Keep credentials, provider transport and response validation inside the local service."""
import asyncio
import json
import math
import os
import re
from dataclasses import dataclass, field
from pathlib import Path
from urllib.parse import urlsplit

import httpx
from dotenv import dotenv_values

ENV = Path(__file__).resolve().parents[1] / ".env"


@dataclass(frozen=True)
class Settings:
    base: str
    model: str
    key: str = field(repr=False)
    timeout: float = 90
    input_rate: float | None = None
    output_rate: float | None = None
    minimal: bool = False

    @property
    def local(self):
        return urlsplit(self.base).hostname in {"127.0.0.1", "localhost", "::1"}

    @property
    def available(self):
        return bool(self.base and self.model and (self.local or self.key))

    def public(self):
        return dict(configured=self.available, local=self.local, model=self.model,
                    endpoint=self.base + "/chat/completions" if self.base else "",
                    inputRate=self.input_rate, outputRate=self.output_rate)


def settings():
    # Read on preview and execution. Tests do not inherit any real provider or credential.
    if os.environ.get("FRAMELINGO_TEST_MODE") == "offline":
        return Settings("", "", "")
    file = dotenv_values(ENV, encoding="utf-8-sig", interpolate=False) if ENV.is_file() else {}

    def value(k):
        return (os.getenv(k, file.get(k)) or "").strip()

    def rate(k):
        if not value(k):
            return None
        number = float(value(k))
        if not math.isfinite(number) or number < 0:
            raise ValueError("rate")
        return number

    base = value("FL_BASE_URL").rstrip("/").removesuffix("/chat/completions")
    model = value("FL_MODEL")
    key = value("FL_API_KEY")
    timeout = float(value("FL_TIMEOUT_SECONDS") or 90)
    mode = value("FL_REQUEST_MODE") or "json"
    if mode not in {"json", "minimal"}:
        raise ValueError("request mode")
    cfg = Settings(base, model, key, timeout, rate("FL_INPUT_CNY_PER_MILLION"), rate("FL_OUTPUT_CNY_PER_MILLION"),
                   mode == "minimal")
    if base:
        url = urlsplit(base)
        if (not url.hostname or url.username is not None or url.password is not None or url.query or url.fragment
                or (url.scheme != "https" and not (url.scheme == "http" and cfg.local))
                or "\\" in base or re.search(r"\s", base) or url.port == 0):
            raise ValueError("endpoint")
    if not 1 <= timeout <= 600 or (key and (key in base or key in model or not key.isascii() or re.search(r"\s", key))):
        raise ValueError("settings")
    return cfg


class ModelFailure(Exception):
    def __init__(self, reason: str, usage=None):
        super().__init__(reason)
        self.reason = reason
        self.usage = usage or {}


def unique_fields(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate field")
    return result


def validate_content(content, number: int | tuple[int, int]):
    if not isinstance(content, str):
        raise ModelFailure("format")
    try:
        row = json.loads(content, object_pairs_hook=unique_fields)
    except (ValueError, RecursionError):
        raise ModelFailure("format") from None
    if isinstance(number, tuple):
        if (not isinstance(row, dict) or set(row) != {"items"}
                or not isinstance(row["items"], list) or len(row["items"]) != 2):
            raise ModelFailure("format")
        return [validate_row(part, n) for part, n in zip(row["items"], number)]
    return validate_row(row, number)


def validate_row(row, number):
    if not isinstance(row, dict) or set(row) != {"id", "ja"}:
        raise ModelFailure("format")
    if type(row["id"]) is not int or row["id"] != number:
        raise ModelFailure("mismatch")
    if not isinstance(row["ja"], str) or not row["ja"].strip():
        raise ModelFailure("empty")
    text = row["ja"].strip().replace("\r\n", "\n")
    if ("-->" in text or re.search(r"[\x00-\x09\x0b-\x1f\ud800-\udfff]", text)
            or any(not line.strip() for line in text.split("\n"))):
        raise ModelFailure("format")
    return text


def usage_info(cfg, data):
    usage = data.get("usage")
    if not isinstance(usage, dict):
        return {}
    result = {}
    for key, name in (("prompt_tokens", "inputTokens"), ("completion_tokens", "outputTokens")):
        if type(usage.get(key)) is int and 0 <= usage[key] < 10**12:
            result[name] = usage[key]
    if len(result) == 2 and cfg.input_rate is not None and cfg.output_rate is not None:
        result["estimatedCny"] = round((result["inputTokens"] * cfg.input_rate +
                                         result["outputTokens"] * cfg.output_rate) / 1_000_000, 9)
    return result


async def completion(cfg: Settings, body: dict):
    headers = {"Authorization": "Bearer " + cfg.key} if cfg.key else {}
    try:
        async with httpx.AsyncClient(timeout=cfg.timeout, trust_env=False, follow_redirects=False) as client:
            response = await asyncio.wait_for(client.post(
                cfg.base + "/chat/completions", json=body, headers=headers), timeout=cfg.timeout)
    except (httpx.TimeoutException, asyncio.TimeoutError):
        raise ModelFailure("timeout") from None
    except (httpx.HTTPError, ValueError, OSError):
        raise ModelFailure("network") from None
    if response.status_code != 200:
        reason = {401:"auth", 403:"auth", 402:"balance", 429:"limit", 408:"timeout", 404:"model"}.get(
            response.status_code, "service")
        raise ModelFailure(reason)
    try:
        data = response.json()
        if not isinstance(data, dict):
            raise ValueError()
        choices = data["choices"]
        if not isinstance(choices, list) or len(choices) != 1 or choices[0].get("finish_reason") not in ("stop", None):
            raise ValueError()
        content = choices[0]["message"]["content"]
    except (AttributeError, KeyError, TypeError, ValueError, RecursionError):
        raise ModelFailure("format") from None
    return content, usage_info(cfg, data)


async def agent_completion(cfg: Settings, body: dict):
    # The shared executor validates the action schema and cue scope. Never pass
    # the rest of the provider envelope (including hidden reasoning) to the UI.
    content, usage = await completion(cfg, body)
    try:
        if not isinstance(content, str) or len(content) > 48000:
            raise ValueError()
        decoded = json.loads(content, object_pairs_hook=unique_fields)
        if not isinstance(decoded, dict) or (cfg.key and (cfg.key in content or
                cfg.key in json.dumps(decoded, ensure_ascii=False))):
            raise ValueError()
    except (ValueError, RecursionError):
        raise ModelFailure("format", usage) from None
    return {"content": content, **usage}


async def invoke(cfg: Settings, body: dict, number: int | tuple[int, int]):
    content, usage = await completion(cfg, body)
    try:
        ja = validate_content(content, number)
        if cfg.key and any(cfg.key in text for text in (ja if isinstance(ja, list) else [ja])):
            raise ModelFailure("format")
    except ModelFailure as exc:
        exc.usage = usage
        raise
    if isinstance(ja, list):
        return {"ja":ja[0], "partnerJa":ja[1], **usage}
    return {"ja": ja, **usage}
