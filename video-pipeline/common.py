from __future__ import annotations

import functools
import json
import os
import re
import subprocess
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

DEFAULT_SITE_URL = "https://podcast.david888.com"
DEFAULT_STATIC_HOST = "https://r2.david888.com"
DEFAULT_FONT_URLS = [
    "https://github.com/google/fonts/raw/main/ofl/notosanstc/NotoSansTC%5Bwght%5D.ttf",
    "https://cdn.jsdelivr.net/gh/google/fonts@main/ofl/notosanstc/NotoSansTC%5Bwght%5D.ttf",
]

# Pantone palette (2026-12-26 定版規格)
ORANGE = (254, 80, 0)      # Pantone Orange 021 C (#FE5000)
ORANGE_D = (227, 82, 5)    # Pantone 1665 C (#E35205)
CREAM = (255, 243, 224)    # #FFF3E0
NAVY = (20, 33, 61)        # #14213D
BROWN = (74, 32, 10)       # #4A200A

TAIPEI_TZ = timezone(timedelta(hours=8))
PIPELINE_DIR = Path(__file__).resolve().parent
ASSETS_DIR = PIPELINE_DIR / "assets"

VTT_CUE_RE = re.compile(
    r"(\d{2}):(\d{2}):(\d{2}\.\d+)\s*-->\s*(\d{2}):(\d{2}):(\d{2}\.\d+)[^\n]*\n(?:<v\s+([^>]+)>)?(.*?)(?=\n\s*\n|\Z)",
    re.S,
)
TOKEN_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._:/+#%&-]*|\s+|.")


@dataclass(frozen=True)
class VttCue:
    index: int
    start: float
    end: float
    speaker: str
    text: str

    @property
    def duration(self) -> float:
        return max(0.0, self.end - self.start)


def get_taipei_today() -> str:
    return datetime.now(TAIPEI_TZ).strftime("%Y-%m-%d")


def _hms_to_sec(h: str, m: str, s: str) -> float:
    return int(h) * 3600 + int(m) * 60 + float(s)


def parse_vtt(vtt_text: str) -> list[VttCue]:
    cues: list[VttCue] = []
    normalized = vtt_text.replace("\r\n", "\n")
    for idx, match in enumerate(VTT_CUE_RE.finditer(normalized)):
        h1, m1, s1, h2, m2, s2, raw_speaker, raw_text = match.groups()
        start = _hms_to_sec(h1, m1, s1)
        end = _hms_to_sec(h2, m2, s2)
        speaker = (raw_speaker or "").strip()
        text = re.sub(r"</?v[^>]*>", "", raw_text).replace("\n", "").strip()
        if text and end > start:
            cues.append(VttCue(index=len(cues), start=start, end=end, speaker=speaker, text=text))
    return cues


def split_sentences(text: str) -> list[str]:
    clean = text.strip()
    if not clean:
        return []
    parts = [s.strip() for s in re.split(r"(?<=[。！？!?])\s*", clean) if s.strip()]
    if len(parts) <= 1 and len(clean) > 48 and re.search(r"[.!?]\s+", clean):
        parts = [s.strip() for s in re.split(r"(?<=[.!?])\s+", clean) if s.strip()]
    return parts or [clean]


def wrap_text(draw: ImageDraw.ImageDraw, text: str, font: ImageFont.ImageFont, max_width: int) -> list[str]:
    tokens = TOKEN_RE.findall(text.strip())
    lines: list[str] = []
    cur = ""
    for token in tokens:
        if not cur and token.isspace():
            continue
        candidate = cur + token
        if draw.textlength(candidate, font=font) <= max_width:
            cur = candidate
            continue
        if cur:
            lines.append(cur.rstrip())
            cur = ""
            if token.isspace():
                continue
        # If a single long token still overflows max_width, fall back to char splitting.
        if draw.textlength(token, font=font) > max_width:
            for ch in token:
                if cur and draw.textlength(cur + ch, font=font) > max_width:
                    lines.append(cur)
                    cur = ch
                else:
                    cur += ch
        else:
            cur = token
    if cur.strip():
        lines.append(cur.rstrip())
    return lines or [""]


@functools.lru_cache(maxsize=64)
def load_font(font_path: str, size: int, weight: int = 800) -> ImageFont.FreeTypeFont:
    font = ImageFont.truetype(font_path, size)
    try:
        font.set_variation_by_axes([weight])
    except Exception:
        pass
    return font


def build_orange_gradient(width: int, height: int) -> Image.Image:
    strip = Image.new("RGB", (1, height), ORANGE)
    px = strip.load()
    denom = max(1, height - 1)
    for y in range(height):
        t = y / denom
        px[0, y] = tuple(int(ORANGE[i] * (1 - t) + ORANGE_D[i] * t) for i in range(3))
    return strip.resize((width, height), resample=Image.Resampling.NEAREST)


def resolve_speaker_label(raw_speaker: str, is_english: bool = False) -> str:
    lowered = raw_speaker.strip().lower()
    if raw_speaker.strip() in {"女", "女聲", "小靜", "主持人A"} or "cordelia" in lowered or "female" in lowered:
        return "Cordelia"
    if raw_speaker.strip() in {"男", "男聲", "阿哲", "主持人B"} or "david" in lowered or "male" in lowered:
        return "David"
    if raw_speaker.strip():
        return raw_speaker.strip()
    return "Host" if is_english else "DAVID888"


def ensure_font(font_path: Path, urls: list[str] | None = None) -> Path:
    if font_path.exists() and font_path.stat().st_size > 1_000_000:
        return font_path
    font_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = font_path.with_suffix(".ttf.tmp")
    for url in urls or DEFAULT_FONT_URLS:
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "david888-video-pipeline/1.0"})
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = resp.read()
            if len(data) > 1_000_000:
                tmp_path.write_bytes(data)
                tmp_path.replace(font_path)
                return font_path
        except Exception as exc:
            print(f"[warn] failed to download font from {url}: {exc}")
    raise RuntimeError(f"Unable to obtain NotoSansTC font at {font_path}")


def http_get_bytes(url: str, headers: dict[str, str] | None = None, timeout: int = 60) -> bytes:
    merged = {"User-Agent": "david888-video-pipeline/1.0"}
    if headers:
        merged.update(headers)
    req = urllib.request.Request(url, headers=merged)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def http_get_text(url: str, headers: dict[str, str] | None = None, timeout: int = 60) -> str:
    return http_get_bytes(url, headers=headers, timeout=timeout).decode("utf-8")


def parse_rss_episodes(rss_xml: str) -> list[dict[str, str]]:
    root = ET.fromstring(rss_xml)
    episodes: list[dict[str, str]] = []
    for item in root.findall("./channel/item"):
        link = (item.findtext("link") or "").strip()
        guid = (item.findtext("guid") or "").strip()
        title = (item.findtext("title") or "").strip()
        date_match = re.search(r"(\d{4}-\d{2}-\d{2})", link) or re.search(r"(\d{4}-\d{2}-\d{2})", guid)
        if not date_match:
            continue
        enclosure = item.find("enclosure")
        audio_url = enclosure.attrib.get("url", "").strip() if enclosure is not None else ""
        audio_type = enclosure.attrib.get("type", "").strip() if enclosure is not None else ""
        episodes.append(
            {
                "date": date_match.group(1),
                "title": title,
                "link": link,
                "audio_url": audio_url,
                "audio_type": audio_type,
            }
        )
    return episodes


def parse_agent_markdown(md_text: str) -> dict[str, Any]:
    lines = md_text.splitlines()
    title = ""
    section = ""
    summary_lines: list[str] = []
    references: list[dict[str, str]] = []
    for line in lines:
        if not title and line.startswith("# "):
            title = line[2:].strip()
            continue
        if line.startswith("## Summary"):
            section = "summary"
            continue
        if line.startswith("## References"):
            section = "references"
            continue
        if line.startswith("## "):
            section = "other"
            continue
        if section == "summary" and line.strip():
            summary_lines.append(line.strip())
        elif section == "references":
            ref_match = re.match(r"^-\s+\[([^\]]+)\]\(([^)]+)\)", line.strip())
            if ref_match:
                references.append({"title": ref_match.group(1).strip(), "url": ref_match.group(2).strip()})
    return {
        "title": title,
        "summary": " ".join(summary_lines).strip(),
        "references": references,
    }


def fetch_episode_inputs(
    work_dir: Path,
    date: str | None = None,
    variant: str = "hacker-news",
    site_url: str = DEFAULT_SITE_URL,
    static_host: str = DEFAULT_STATIC_HOST,
) -> dict[str, Any]:
    base = site_url.rstrip("/")
    static_base = static_host.rstrip("/")
    rss_path = "/rss-en.xml" if variant == "en" else "/rss.xml"

    rss_episodes: list[dict[str, str]] = []
    try:
        rss_episodes = parse_rss_episodes(http_get_text(f"{base}{rss_path}", timeout=30))
    except Exception as exc:
        print(f"[warn] unable to read RSS feed {base}{rss_path}: {exc}")

    target_date = date
    if not target_date:
        if rss_episodes:
            target_date = rss_episodes[0]["date"]
        else:
            target_date = get_taipei_today()

    ep_path = f"/post/{target_date}/{variant}" if variant != "hacker-news" else f"/post/{target_date}"
    vtt_url = f"{base}{ep_path}/transcript.vtt"
    vtt_text = http_get_text(vtt_url, timeout=30)
    vtt_path = work_dir / "transcript.vtt"
    vtt_path.write_text(vtt_text, encoding="utf-8")

    md_url = f"{base}/agent-markdown/post/{target_date}"
    md_meta: dict[str, Any] = {"title": "", "summary": "", "references": []}
    if variant == "hacker-news":
        try:
            md_text = http_get_text(md_url, timeout=30)
            md_meta = parse_agent_markdown(md_text)
        except Exception as exc:
            print(f"[warn] unable to read agent markdown {md_url}: {exc}")

    matched_rss = next((ep for ep in rss_episodes if ep["date"] == target_date), None)
    yyyy, mm, dd = target_date.split("-")
    fallback_audio_url = f"{static_base}/{yyyy}/{mm}/{dd}/production/{variant}-{target_date}.mp3"
    audio_url = (matched_rss or {}).get("audio_url") or fallback_audio_url

    audio_bytes = http_get_bytes(audio_url, timeout=120)
    audio_path = work_dir / "audio.bin"
    audio_path.write_bytes(audio_bytes)

    episode_title = md_meta.get("title") or (matched_rss or {}).get("title") or f"{target_date} DAVID888 Daily"
    episode_meta = {
        "date": target_date,
        "variant": variant,
        "title": episode_title,
        "summary": md_meta.get("summary", ""),
        "references": md_meta.get("references", []),
        "audio_url": audio_url,
        "vtt_url": vtt_url,
    }
    (work_dir / "episode_meta.json").write_text(json.dumps(episode_meta, ensure_ascii=False, indent=2), encoding="utf-8")
    return {
        "date": target_date,
        "variant": variant,
        "vtt_path": vtt_path,
        "audio_path": audio_path,
        "meta": episode_meta,
    }


def probe_duration(media_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(media_path),
        ],
        text=True,
    ).strip()
    return round(float(out), 2)
