from __future__ import annotations

import json
import os
import re
import urllib.request
from typing import Any

from common import VttCue


def _strip_json_fence(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        first_nl = text.find("\n")
        if first_nl != -1:
            text = text[first_nl + 1 :]
        if text.endswith("```"):
            text = text[:-3]
    return text.strip()


def _truncate_text(text: str, limit: int) -> str:
    clean = re.sub(r"\s+", " ", text).strip()
    if len(clean) <= limit:
        return clean
    return clean[: max(1, limit - 1)].rstrip() + "…"


def fallback_plan_stories(
    cues: list[VttCue],
    episode_meta: dict[str, Any],
    top_n: int = 3,
) -> list[dict[str, Any]]:
    if not cues:
        return []

    references = episode_meta.get("references") or []
    # Pair consecutive cues (typically Cordelia setup + David deep dive) and skip short closing cue.
    groups: list[list[int]] = []
    i = 0
    while i < len(cues):
        if i == len(cues) - 1 and cues[i].duration < 25 and groups:
            break
        if i + 1 < len(cues):
            groups.append([i, i + 1])
            i += 2
        else:
            groups.append([i])
            i += 1

    planned: list[dict[str, Any]] = []
    for story_idx, idxs in enumerate(groups, start=1):
        ref = references[story_idx - 1] if story_idx - 1 < len(references) else {}
        ref_title = str(ref.get("title") or "").strip()
        snippet = cues[idxs[0]].text
        title = _truncate_text(ref_title or snippet, 14)
        subtitle = _truncate_text(cues[idxs[-1]].text, 18)
        kw = _truncate_text(ref_title.split(":")[0] if ref_title else title, 10)
        kw2 = _truncate_text(subtitle, 12)
        total_dur = sum(cues[idx].duration for idx in idxs)
        planned.append(
            {
                "num": story_idx,
                "cueIndices": idxs,
                "title": title,
                "subtitle": subtitle,
                "kw": kw,
                "kw2": kw2,
                "score": round(total_dur, 1),
                "socialHook": f"{title}：{subtitle}\n\n你怎麼看這項技術趨勢？",
            }
        )

    ranked = sorted(planned, key=lambda item: (-float(item["score"]), int(item["num"])))
    selected = ranked[: max(1, top_n)]
    for rank, item in enumerate(selected, start=1):
        item["rank"] = rank
    return selected


def normalize_llm_stories(
    raw_stories: Any,
    cues: list[VttCue],
    top_n: int = 3,
) -> list[dict[str, Any]]:
    if not isinstance(raw_stories, list) or not cues:
        return []

    max_cue_idx = len(cues) - 1
    used_cues: set[int] = set()
    cleaned: list[dict[str, Any]] = []

    for fallback_num, entry in enumerate(raw_stories, start=1):
        if not isinstance(entry, dict):
            continue
        raw_indices = entry.get("cueIndices") or entry.get("idxs") or []
        if not isinstance(raw_indices, list):
            continue
        indices = sorted({int(x) for x in raw_indices if isinstance(x, (int, float)) and 0 <= int(x) <= max_cue_idx})
        indices = [idx for idx in indices if idx not in used_cues]
        if not indices:
            continue
        # Ensure contiguous range if small gap was omitted inside one story.
        if indices[-1] - indices[0] <= 6:
            indices = [idx for idx in range(indices[0], indices[-1] + 1) if idx not in used_cues]
        if not indices:
            continue
        dur = cues[indices[-1]].end - cues[indices[0]].start
        if dur < 12:
            continue

        title = _truncate_text(str(entry.get("title") or "").strip(), 16)
        subtitle = _truncate_text(str(entry.get("subtitle") or "").strip(), 22)
        kw = _truncate_text(str(entry.get("kw") or "").strip(), 12)
        kw2 = _truncate_text(str(entry.get("kw2") or "").strip(), 14)
        if not (title and subtitle and kw and kw2):
            continue

        score = entry.get("score", 50)
        try:
            numeric_score = float(score)
        except (TypeError, ValueError):
            numeric_score = 50.0

        social_hook = str(entry.get("socialHook") or "").strip()
        if not social_hook:
            social_hook = f"{title} — {subtitle}\n\n如果是你會怎麼選？"

        used_cues.update(indices)
        cleaned.append(
            {
                "num": int(entry.get("num") or fallback_num),
                "cueIndices": indices,
                "title": title,
                "subtitle": subtitle,
                "kw": kw,
                "kw2": kw2,
                "score": numeric_score,
                "socialHook": social_hook,
            }
        )

    if not cleaned:
        return []

    ranked = sorted(cleaned, key=lambda item: (-float(item["score"]), int(item["num"])))
    selected = ranked[: max(1, top_n)]
    for rank, item in enumerate(selected, start=1):
        item["rank"] = rank
    return selected


def call_llm_story_planner(
    cues: list[VttCue],
    episode_meta: dict[str, Any],
    top_n: int = 3,
    api_base: str = "",
    api_key: str = "",
    model: str = "",
) -> list[dict[str, Any]]:
    cue_lines = [
        f"[{cue.index}] ({cue.speaker or '未知'}, {cue.duration:.1f}s) {cue.text}"
        for cue in cues
    ]
    refs = episode_meta.get("references") or []
    ref_lines = [f"- {r.get('title', '')}" for r in refs]

    system_prompt = (
        "你是 DAVID888 Daily 科技 Podcast 的短影音總監。"
        "請根據逐字稿分段編號 [0..N]，把整集拆成獨立的單點科技新聞故事（通常由女主持人 Cordelia 開場＋男主持人 David 深入解析為一則），"
        "並為每則撰寫適合直式短影音卡片的台灣繁體中文標題、副標、兩行大字關鍵字與社群鉤子文案。"
        "嚴格只輸出 JSON 物件，格式為 {\"stories\": [...]}。"
    )

    user_prompt = f"""節目日期：{episode_meta.get('date', '')}
集數標題：{episode_meta.get('title', '')}

參考新聞標題：
{chr(10).join(ref_lines) if ref_lines else '（無）'}

逐字稿分段：
{chr(10).join(cue_lines)}

請輸出 JSON：
{{
  "stories": [
    {{
      "num": 1,
      "cueIndices": [0, 1],
      "title": "主標題（<=13中文字，具新聞衝突或亮點）",
      "subtitle": "副標題（<=18中文字，補充核心事實或數字）",
      "kw": "關鍵字第一行（<=9中文字，放奶油卡片大字）",
      "kw2": "關鍵字第二行（<=12中文字，放橘色重點字）",
      "score": 92,
      "socialHook": "Threads/IG 貼文文案：第一句是吸睛鉤子，中間 2 句講技術或產業代價，結尾提出一個開放問題；不要放任何網址"
    }}
  ]
}}

規則：
1. 不要把純結尾道別段（例如最後一句「明天同一時間再見」）算成故事。
2. cueIndices 必須對應連續且完整的同一則新聞（不可跨故事重疊），並選出至少 {max(top_n, 3)} 則以上供排序挑最強 Top {top_n}。
3. 一律使用台灣繁體中文用語（軟體、記憶體、影片、檔案、預設等），不可用簡體字或中國大陸用語。
4. 嚴格遵守字數上限，避免畫面文字溢出。"""

    endpoint = f"{api_base.rstrip('/')}/chat/completions"
    payload = json.dumps(
        {
            "model": model,
            "temperature": 0.3,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        endpoint,
        data=payload,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
            "User-Agent": "david888-video-pipeline/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=90) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    content = data["choices"][0]["message"]["content"]
    parsed = json.loads(_strip_json_fence(content))
    raw_stories = parsed.get("stories") if isinstance(parsed, dict) else parsed
    normalized = normalize_llm_stories(raw_stories, cues, top_n=top_n)
    if not normalized:
        raise ValueError("LLM returned empty or invalid stories plan")
    return normalized


def plan_stories(
    cues: list[VttCue],
    episode_meta: dict[str, Any],
    top_n: int = 3,
    api_base: str | None = None,
    api_key: str | None = None,
    model: str | None = None,
) -> tuple[list[dict[str, Any]], str]:
    resolved_key = (api_key if api_key is not None else os.environ.get("LLM_API_KEY", "")).strip()
    resolved_base = (api_base if api_base is not None else os.environ.get("LLM_API_BASE", "https://llm.glsoft.ai/v1")).strip()
    resolved_model = (model if model is not None else os.environ.get("LLM_MODEL", "group/do")).strip()

    if resolved_key and resolved_base and resolved_model:
        try:
            stories = call_llm_story_planner(
                cues,
                episode_meta,
                top_n=top_n,
                api_base=resolved_base,
                api_key=resolved_key,
                model=resolved_model,
            )
            return stories, f"llm:{resolved_model}"
        except Exception as exc:
            print(f"[warn] LLM story planner failed, using deterministic fallback: {exc}")

    return fallback_plan_stories(cues, episode_meta, top_n=top_n), "fallback"
