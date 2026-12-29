from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

from common import (
    ASSETS_DIR,
    BROWN,
    CREAM,
    NAVY,
    ORANGE_D,
    VttCue,
    build_orange_gradient,
    load_font,
    probe_duration,
    resolve_speaker_label,
    split_sentences,
    wrap_text,
)

W, H = 1080, 1920


def render_vertical_stories(
    cues: list[VttCue],
    stories: list[dict[str, Any]],
    audio_path: Path,
    font_path: Path,
    out_dir: Path,
    date_str: str,
    variant: str = "hacker-news",
    speed: float = 1.5,
) -> list[dict[str, Any]]:
    out_dir.mkdir(parents=True, exist_ok=True)
    is_english = variant == "en"
    font_str = str(font_path)

    logo = Image.open(ASSETS_DIR / "logo-512.png").convert("RGB").resize((150, 150))
    qr = Image.open(ASSETS_DIR / "qr-podcast.png").convert("RGB").resize((190, 190))
    bg_template = build_orange_gradient(W, H)

    f_date = load_font(font_str, 44)
    f_title = load_font(font_str, 78)
    f_sub = load_font(font_str, 50)
    f_kw2 = load_font(font_str, 54)
    f_body = load_font(font_str, 60)
    f_footer_url = load_font(font_str, 52)
    f_small = load_font(font_str, 42)

    brand_header = f"{date_str} · DAVID888 Daily"
    footer_cta = "Scan QR for full episode" if is_english else "掃 QR 聽完整版"

    rendered: list[dict[str, Any]] = []
    for story in stories:
        num = int(story["num"])
        idxs = [int(i) for i in story["cueIndices"]]
        title = str(story["title"])
        subtitle = str(story["subtitle"])
        kw = str(story["kw"])
        kw2 = str(story["kw2"])

        start = cues[idxs[0]].start
        end = cues[idxs[-1]].end
        dur = max(0.5, end - start)

        slug = f"story{num:02d}"
        frames_dir = out_dir / slug
        frames_dir.mkdir(parents=True, exist_ok=True)

        items: list[tuple[str, str, float]] = []
        for idx in idxs:
            cue = cues[idx]
            sents = split_sentences(cue.text)
            total_chars = max(1, sum(len(s) for s in sents))
            for sent in sents:
                items.append((sent, cue.speaker, cue.duration * len(sent) / total_chars))

        if not items:
            continue

        elapsed = 0.0
        concat_path = frames_dir / "concat.txt"
        with concat_path.open("w", encoding="utf-8") as cf:
            for fi, (sent, sp, raw_d) in enumerate(items):
                img = bg_template.copy()
                dr = ImageDraw.Draw(img)

                # Header: logo card left, date + title + subtitle
                dr.rounded_rectangle([50, 45, 215, 210], radius=28, fill=CREAM)
                img.paste(logo, (57, 52))
                dr.text((245, 55), brand_header, font=f_date, fill=CREAM)

                y = 125
                for line in wrap_text(dr, title, f_title, W - 300)[:2]:
                    dr.text((245, y), line, font=f_title, fill=(255, 255, 255))
                    y += 92
                y = max(y, 230)
                for line in wrap_text(dr, subtitle, f_sub, W - 140)[:2]:
                    dr.text((70, y + 18), line, font=f_sub, fill=CREAM)
                    y += 66

                # Keyword card
                dr.rounded_rectangle([60, 470, W - 60, 820], radius=40, fill=CREAM)
                kw_size = 92
                while dr.textlength(kw, font=load_font(font_str, kw_size)) > W - 200 and kw_size > 44:
                    kw_size -= 6
                fk = load_font(font_str, kw_size)
                tw = dr.textlength(kw, font=fk)
                dr.text(((W - tw) / 2, 560), kw, font=fk, fill=BROWN)

                kw2_size = 54
                while dr.textlength(kw2, font=load_font(font_str, kw2_size)) > W - 180 and kw2_size > 34:
                    kw2_size -= 4
                fk2 = load_font(font_str, kw2_size)
                tw2 = dr.textlength(kw2, font=fk2)
                dr.text(((W - tw2) / 2, 700), kw2, font=fk2, fill=ORANGE_D)

                # Speaker pill
                speaker_label = resolve_speaker_label(sp, is_english=is_english)
                dr.rounded_rectangle([60, 860, 420, 940], radius=24, fill=NAVY)
                dr.text((95, 875), speaker_label, font=f_sub, fill=CREAM)

                # Subtitle card above footer band
                lines = wrap_text(dr, sent, f_body, W - 220)
                if len(lines) > 6:
                    lines = lines[:6]
                card_h = len(lines) * 86 + 70
                card_y = min(980, 1620 - card_h)
                dr.rounded_rectangle([60, card_y, W - 60, card_y + card_h], radius=36, fill=NAVY)
                ty = card_y + 35
                for line in lines:
                    dr.text((110, ty), line, font=f_body, fill=(255, 255, 255))
                    ty += 86

                # Footer band with QR + progress bar
                dr.rectangle([0, 1640, W, H], fill=CREAM)
                img.paste(qr, (60, 1665))
                dr.text((290, 1700), "podcast.david888.com", font=f_footer_url, fill=BROWN)
                dr.text((290, 1785), footer_cta, font=f_small, fill=ORANGE_D)

                progress_w = max(8, min(W, int(W * (elapsed + raw_d) / dur)))
                dr.rectangle([0, H - 12, progress_w, H], fill=NAVY)

                frame_name = f"f{fi:03d}.png"
                img.save(frames_dir / frame_name)
                cf.write(f"file '{frame_name}'\nduration {max(0.05, raw_d / speed):.3f}\n")
                elapsed += raw_d
            cf.write(f"file 'f{len(items) - 1:03d}.png'\n")

        video_path = out_dir / f"{slug}.mp4"
        cover_path = out_dir / f"{slug}-cover.jpg"
        target_dur = dur / speed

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
                "-ss",
                f"{start:.3f}",
                "-i",
                str(audio_path),
                "-map",
                "0:v",
                "-map",
                "1:a",
                "-t",
                f"{target_dur:.3f}",
                "-af",
                f"atempo={speed}",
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

        cover_seek = min(5.0, max(0.5, target_dur * 0.25))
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
        rendered.append(
            {
                "num": num,
                "rank": int(story.get("rank") or len(rendered) + 1),
                "title": title,
                "subtitle": subtitle,
                "kw": kw,
                "kw2": kw2,
                "socialHook": story.get("socialHook", ""),
                "file": video_path.name,
                "cover": cover_path.name,
                "durationSec": actual_dur,
                "sizeBytes": video_path.stat().st_size,
                "width": W,
                "height": H,
                "speed": speed,
                "startSec": round(start, 2),
                "endSec": round(end, 2),
            }
        )
        print(f"[stories] rendered {slug} ({title}) -> {actual_dur:.1f}s", flush=True)

    return rendered
