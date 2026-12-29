from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from common import (
    DEFAULT_SITE_URL,
    DEFAULT_STATIC_HOST,
    PIPELINE_DIR,
    ensure_font,
    fetch_episode_inputs,
    parse_vtt,
)
from plan_stories import plan_stories
from render_full import render_full_horizontal
from render_stories import render_vertical_stories


def build_video_prefix(date_str: str, variant: str) -> str:
    yyyy, mm, dd = date_str.split("-")
    return f"videos/{yyyy}/{mm}/{dd}/{variant}"


def check_remote_manifest_exists(
    date_str: str,
    variant: str,
    static_host: str = DEFAULT_STATIC_HOST,
) -> bool:
    prefix = build_video_prefix(date_str, variant)
    url = f"{static_host.rstrip('/')}/{prefix}/manifest.json"
    req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": "david888-video-pipeline/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return 200 <= resp.status < 300
    except urllib.error.HTTPError:
        return False
    except Exception:
        return False


def _guess_content_type(file_path: Path) -> str:
    name = file_path.name.lower()
    if name.endswith(".mp4"):
        return "video/mp4"
    if name.endswith(".jpg") or name.endswith(".jpeg"):
        return "image/jpeg"
    if name.endswith(".json"):
        return "application/json; charset=utf-8"
    return "application/octet-stream"


def _cache_control_for(file_path: Path) -> str:
    if file_path.name == "manifest.json":
        return "public, max-age=300"
    return "public, max-age=31536000, immutable"


def upload_via_r2_s3(
    uploads: list[tuple[Path, str]],
    account_id: str,
    access_key_id: str,
    secret_access_key: str,
    bucket: str,
) -> None:
    import boto3

    client = boto3.client(
        "s3",
        endpoint_url=f"https://{account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=access_key_id,
        aws_secret_access_key=secret_access_key,
        region_name="auto",
    )
    for local_path, object_key in uploads:
        print(f"[upload:s3] {local_path.name} -> r2://{bucket}/{object_key}", flush=True)
        client.upload_file(
            str(local_path),
            bucket,
            object_key,
            ExtraArgs={
                "ContentType": _guess_content_type(local_path),
                "CacheControl": _cache_control_for(local_path),
            },
        )


def upload_via_worker(
    uploads: list[tuple[Path, str]],
    worker_url: str,
    api_secret: str,
) -> None:
    endpoint_base = worker_url.rstrip("/")
    for local_path, object_key in uploads:
        print(f"[upload:worker] {local_path.name} -> {object_key}", flush=True)
        req = urllib.request.Request(
            f"{endpoint_base}/videos/upload?key={urllib.request.quote(object_key, safe='/')}",
            data=local_path.read_bytes(),
            method="POST",
            headers={
                "Authorization": f"Bearer {api_secret}",
                "Content-Type": _guess_content_type(local_path),
                "X-Cache-Control": _cache_control_for(local_path),
                "User-Agent": "david888-video-pipeline/1.0",
            },
        )
        with urllib.request.urlopen(req, timeout=180) as resp:
            if resp.status < 200 or resp.status >= 300:
                raise RuntimeError(f"Worker upload failed ({resp.status}) for {object_key}")


def build_manifest(
    date_str: str,
    variant: str,
    episode_title: str,
    prefix: str,
    planner_source: str,
    shorts: list[dict[str, Any]],
    full_info: dict[str, Any] | None = None,
) -> dict[str, Any]:
    manifest: dict[str, Any] = {
        "version": 1,
        "date": date_str,
        "variant": variant,
        "episodeTitle": episode_title,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "planner": planner_source,
        "topN": len(shorts),
        "shorts": [
            {
                "num": item["num"],
                "rank": item["rank"],
                "title": item["title"],
                "subtitle": item["subtitle"],
                "kw": item["kw"],
                "kw2": item["kw2"],
                "socialHook": item["socialHook"],
                "videoKey": f"{prefix}/{item['file']}",
                "coverKey": f"{prefix}/{item['cover']}",
                "durationSec": item["durationSec"],
                "sizeBytes": item["sizeBytes"],
                "width": item["width"],
                "height": item["height"],
                "speed": item["speed"],
                "startSec": item["startSec"],
                "endSec": item["endSec"],
            }
            for item in shorts
        ],
    }
    if full_info:
        manifest["full"] = {
            "title": full_info["title"],
            "videoKey": f"{prefix}/{full_info['file']}",
            "coverKey": f"{prefix}/{full_info['cover']}",
            "durationSec": full_info["durationSec"],
            "sizeBytes": full_info["sizeBytes"],
            "width": full_info["width"],
            "height": full_info["height"],
            "speed": full_info["speed"],
        }
    return manifest


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate Top-N vertical story videos (and optional full video) for DAVID888 Daily")
    parser.add_argument("--date", default="", help="Episode date YYYY-MM-DD (defaults to latest RSS episode)")
    parser.add_argument("--variant", default="hacker-news", help="Episode variant (hacker-news or en)")
    parser.add_argument("--top-n", type=int, default=3, help="Number of highlight vertical videos to render (default: 3)")
    parser.add_argument("--speed", type=float, default=1.5, help="Playback speed for vertical shorts (default: 1.5)")
    parser.add_argument("--include-full", action="store_true", help="Also render full horizontal 1080p episode video")
    parser.add_argument("--force", action="store_true", help="Re-render even if manifest.json already exists remotely")
    parser.add_argument("--skip-upload", action="store_true", help="Render locally without uploading to R2")
    parser.add_argument("--work-dir", default="", help="Working directory for downloaded inputs & output videos")
    parser.add_argument("--font-path", default="", help="Path to NotoSansTC.ttf (auto-downloaded if missing)")
    parser.add_argument("--site-url", default=os.environ.get("SITE_URL", DEFAULT_SITE_URL))
    parser.add_argument("--static-host", default=os.environ.get("STATIC_HOST", DEFAULT_STATIC_HOST))
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    variant = "hacker-news" if args.variant == "main" else args.variant

    work_dir = Path(args.work_dir) if args.work_dir else (PIPELINE_DIR / "out" / (args.date or "latest"))
    work_dir.mkdir(parents=True, exist_ok=True)

    if args.date and not args.force and not args.skip_upload:
        if check_remote_manifest_exists(args.date, variant, static_host=args.static_host):
            print(f"[skip] remote manifest already exists for {args.date} ({variant}); pass --force to regenerate")
            return 0

    inputs = fetch_episode_inputs(
        work_dir=work_dir,
        date=args.date or None,
        variant=variant,
        site_url=args.site_url,
        static_host=args.static_host,
    )
    date_str = inputs["date"]
    if not args.date and not args.force and not args.skip_upload:
        if check_remote_manifest_exists(date_str, variant, static_host=args.static_host):
            print(f"[skip] remote manifest already exists for {date_str} ({variant}); pass --force to regenerate")
            return 0

    font_path = ensure_font(Path(args.font_path) if args.font_path else (PIPELINE_DIR / ".cache" / "NotoSansTC.ttf"))
    vtt_text = inputs["vtt_path"].read_text(encoding="utf-8")
    cues = parse_vtt(vtt_text)
    if not cues:
        raise RuntimeError(f"No cues found in {inputs['vtt_path']}")

    stories, planner_source = plan_stories(cues, inputs["meta"], top_n=args.top_n)
    if not stories:
        raise RuntimeError("Story planner produced zero stories")

    (work_dir / "stories_plan.json").write_text(json.dumps(stories, ensure_ascii=False, indent=2), encoding="utf-8")
    out_dir = work_dir / "dist"

    shorts = render_vertical_stories(
        cues=cues,
        stories=stories,
        audio_path=inputs["audio_path"],
        font_path=font_path,
        out_dir=out_dir,
        date_str=date_str,
        variant=variant,
        speed=args.speed,
    )

    full_info: dict[str, Any] | None = None
    if args.include_full:
        full_info = render_full_horizontal(
            cues=cues,
            audio_path=inputs["audio_path"],
            font_path=font_path,
            out_dir=out_dir,
            date_str=date_str,
            episode_title=inputs["meta"]["title"],
            variant=variant,
        )

    prefix = build_video_prefix(date_str, variant)
    manifest = build_manifest(
        date_str=date_str,
        variant=variant,
        episode_title=inputs["meta"]["title"],
        prefix=prefix,
        planner_source=planner_source,
        shorts=shorts,
        full_info=full_info,
    )
    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")

    uploads: list[tuple[Path, str]] = []
    for item in manifest["shorts"]:
        uploads.append((out_dir / Path(item["videoKey"]).name, item["videoKey"]))
        uploads.append((out_dir / Path(item["coverKey"]).name, item["coverKey"]))
    if full_info:
        uploads.append((out_dir / full_info["file"], manifest["full"]["videoKey"]))
        uploads.append((out_dir / full_info["cover"], manifest["full"]["coverKey"]))
    # Upload manifest.json last so website never sees dangling references.
    uploads.append((manifest_path, f"{prefix}/manifest.json"))

    if not args.skip_upload:
        account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "379570860738dd1757ba7f67ef2bdffe").strip()
        r2_key_id = os.environ.get("R2_ACCESS_KEY_ID", "").strip()
        r2_secret = os.environ.get("R2_SECRET_ACCESS_KEY", "").strip()
        r2_bucket = os.environ.get("R2_BUCKET", "hacker-news").strip()
        worker_url = os.environ.get("WORKER_URL", "").strip()
        worker_secret = os.environ.get("WORKFLOW_API_SECRET", "").strip()

        if r2_key_id and r2_secret and account_id:
            upload_via_r2_s3(uploads, account_id, r2_key_id, r2_secret, r2_bucket)
        elif worker_url and worker_secret:
            upload_via_worker(uploads, worker_url, worker_secret)
        else:
            raise RuntimeError(
                "Missing upload credentials: configure R2_ACCESS_KEY_ID + R2_SECRET_ACCESS_KEY "
                "or WORKER_URL + WORKFLOW_API_SECRET (or pass --skip-upload for local dry-run)."
            )

    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        static_base = args.static_host.rstrip("/")
        lines = [
            f"### {date_str} ({variant}) 影片產出完成 ({planner_source})",
            "",
            f"- 頁面網址：{args.site_url.rstrip('/')}/post/{date_str}{'' if variant == 'hacker-news' else '/' + variant}",
            f"- Manifest：`{static_base}/{prefix}/manifest.json`",
            "",
            "| # | 標題 | 關鍵字 | 時長 | 檔案 |",
            "| --- | --- | --- | --- | --- |",
        ]
        for item in manifest["shorts"]:
            lines.append(
                f"| {item['rank']} | {item['title']} | {item['kw']} / {item['kw2']} | {item['durationSec']}s | "
                f"[MP4]({static_base}/{item['videoKey']}) |"
            )
        if full_info:
            lines.append(f"\n- 整集橫式：[full.mp4]({static_base}/{manifest['full']['videoKey']}) ({full_info['durationSec']}s)")
        with open(summary_path, "a", encoding="utf-8") as sf:
            sf.write("\n".join(lines) + "\n")

    print(f"[done] generated {len(shorts)} vertical videos for {date_str} at {out_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
