from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

from common import (
    VttCue,
    load_font,
    probe_duration,
    resolve_speaker_label,
    split_sentences,
    wrap_text,
)

W, H = 1920, 1080


def render_full_horizontal(
    cues: list[VttCue],
    audio_path: Path,
    font_path: Path,
    out_dir: Path,
    date_str: str,
    episode_title: str,
    variant: str = "hacker-news",
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    frames_dir = out_dir / "frames_full"
    frames_dir.mkdir(parents=True, exist_ok=True)
    is_english = variant == "en"
    font_str = str(font_path)

    f_small = load_font(font_str, 36)
    f_title = load_font(font_str, 58)
    f_body = load_font(font_str, 54)
    f_sp = load_font(font_str, 44)

    total_end = max(1.0, cues[-1].end)
    header_label = f"{date_str} · DAVID888 Daily Tech" if is_english else f"{date_str} · DAVID888 Daily 每日放送"

    idx = 0
    concat_path = frames_dir / "concat_full.txt"
    with concat_path.open("w", encoding="utf-8") as cf:
        for cue in cues:
            sents = split_sentences(cue.text)
            total_chars = max(1, sum(len(s) for s in sents))
            for sent in sents:
                d = cue.duration * len(sent) / total_chars
                img = Image.new("RGB", (W, H), (13, 20, 38))
                dr = ImageDraw.Draw(img)

                dr.rectangle([0, 0, W, 14], fill=(245, 166, 35))
                dr.rectangle([0, H - 10, int(W * cue.start / total_end), H], fill=(245, 166, 35))
                dr.text((80, 60), header_label, font=f_small, fill=(160, 175, 200))

                y = 140
                for line in wrap_text(dr, episode_title, f_title, W - 160)[:2]:
                    dr.text((80, y), line, font=f_title, fill=(255, 255, 255))
                    y += 78

                speaker = resolve_speaker_label(cue.speaker, is_english=is_english)
                dr.rounded_rectangle([80, y + 30, 420, y + 110], radius=24, fill=(245, 166, 35))
                dr.text((110, y + 45), speaker, font=f_sp, fill=(13, 20, 38))

                lines = wrap_text(dr, sent, f_body, W - 320)[:5]
                card_h = len(lines) * 76 + 70
                card_y = H - 180 - card_h
                dr.rounded_rectangle(
                    [80, card_y, W - 80, card_y + card_h],
                    radius=32,
                    fill=(24, 36, 62),
                    outline=(70, 90, 130),
                    width=3,
                )
                ty = card_y + 35
                for line in lines:
                    dr.text((130, ty), line, font=f_body, fill=(255, 255, 255))
                    ty += 76

                dr.text((80, H - 110), "podcast.david888.com", font=f_small, fill=(160, 175, 200))

                frame_name = f"f{idx:04d}.png"
                img.save(frames_dir / frame_name)
                cf.write(f"file '{frame_name}'\nduration {max(0.05, d):.3f}\n")
                idx += 1
        if idx > 0:
            cf.write(f"file 'f{idx - 1:04d}.png'\n")

    video_path = out_dir / "full.mp4"
    cover_path = out_dir / "full-cover.jpg"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_path),
            "-i",
            str(audio_path),
            "-map",
            "0:v",
            "-map",
            "1:a",
            "-shortest",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-tune",
            "stillimage",
            "-pix_fmt",
            "yuv420p",
            "-r",
            "30",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+faststart",
            str(video_path),
        ],
        check=True,
    )

    cover_seek = min(5.0, max(0.5, total_end * 0.1))
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-v",
            "error",
            "-ss",
            f"{cover_seek:.2f}",
            "-i",
            str(video_path),
            "-frames:v",
            "1",
            "-q:v",
            "2",
            str(cover_path),
        ],
        check=True,
    )

    actual_dur = probe_duration(video_path)
    print(f"[full] rendered full.mp4 -> {actual_dur:.1f}s ({idx} frames)", flush=True)
    return {
        "title": episode_title,
        "file": video_path.name,
        "cover": cover_path.name,
        "durationSec": actual_dur,
        "sizeBytes": video_path.stat().st_size,
        "width": W,
        "height": H,
        "speed": 1.0,
    }
