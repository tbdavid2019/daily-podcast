from __future__ import annotations

import sys
import unittest
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

PIPELINE_DIR = Path(__file__).resolve().parents[1]
if str(PIPELINE_DIR) not in sys.path:
    sys.path.insert(0, str(PIPELINE_DIR))

from common import build_orange_gradient, parse_agent_markdown, parse_rss_episodes, parse_vtt, split_sentences, wrap_text  # noqa: E402
from plan_stories import fallback_plan_stories, normalize_llm_stories  # noqa: E402
from run_pipeline import build_manifest, build_video_prefix  # noqa: E402

SAMPLE_VTT = """WEBVTT
NOTE Title: 2026-12-28 測試集

1
00:00:00.000 --> 00:00:40.000
<v 女>歡迎收聽 DAVID888 Daily 每日放送，我是 Cordelia。今天討論 SHA-512 攻擊突破！

2
00:00:40.000 --> 00:01:25.000
<v 男>我是 David。這次研究把 38 步碰撞複雜度壓到 2 的 53 次方。

3
00:01:25.000 --> 00:02:00.000
<v 女>接著來看 JSON Huang 專案，在 Blackwell GPU 上達到 131 GB/s。

4
00:02:00.000 --> 00:02:45.000
<v 男>但它沒有算進 PCIe 傳輸時間，實際服務仍受限於總線延遲。

5
00:02:45.000 --> 00:03:20.000
<v 女>第三則來看 NVIDIA 消耗全球 6% 到 9% 的 EUV 產能。

6
00:03:20.000 --> 00:04:10.000
<v 男>關鍵在於 HBM3E 與 HBM4 疊加了多層 EUV 曝光。

7
00:04:10.000 --> 00:04:25.000
<v 女>感謝大家的收聽，明天同一時間再見！
"""


class VideoPipelineTests(unittest.TestCase):
    def test_parse_vtt_and_split_sentences(self) -> None:
        cues = parse_vtt(SAMPLE_VTT)
        self.assertEqual(len(cues), 7)
        self.assertEqual(cues[0].speaker, "女")
        self.assertAlmostEqual(cues[0].duration, 40.0)
        sents = split_sentences(cues[0].text)
        self.assertEqual(len(sents), 2)

    def test_wrap_text_keeps_ascii_words_intact(self) -> None:
        img = Image.new("RGB", (600, 200))
        draw = ImageDraw.Draw(img)
        font = ImageFont.load_default()
        lines = wrap_text(draw, "NVIDIA Blackwell JSONHuang", font, max_width=100)
        self.assertTrue(all("NVIDI\n" not in line for line in lines))
        self.assertIn("NVIDIA", lines[0])

    def test_build_orange_gradient_dimensions(self) -> None:
        grad = build_orange_gradient(108, 192)
        self.assertEqual(grad.size, (108, 192))
        self.assertEqual(grad.getpixel((0, 0)), (254, 80, 0))
        self.assertEqual(grad.getpixel((0, 191)), (227, 82, 5))

    def test_fallback_plan_selects_top_3_and_skips_short_outro(self) -> None:
        cues = parse_vtt(SAMPLE_VTT)
        meta = {
            "date": "2026-12-28",
            "title": "測試標題",
            "references": [
                {"title": "SHA-512 Collision"},
                {"title": "JSON Huang GPU"},
                {"title": "Nvidia EUV Capacity"},
            ],
        }
        planned = fallback_plan_stories(cues, meta, top_n=3)
        self.assertEqual(len(planned), 3)
        self.assertEqual([item["rank"] for item in planned], [1, 2, 3])
        all_indices = [idx for item in planned for idx in item["cueIndices"]]
        self.assertNotIn(6, all_indices)

    def test_normalize_llm_stories_dedupes_and_ranks(self) -> None:
        cues = parse_vtt(SAMPLE_VTT)
        raw = [
            {
                "num": 1,
                "cueIndices": [0, 1],
                "title": "SHA-512 碰撞突破",
                "subtitle": "38 步降到 2^53",
                "kw": "指數斷崖",
                "kw2": "第 39 步暴增",
                "score": 88,
                "socialHook": "Hook 1",
            },
            {
                "num": 2,
                "cueIndices": [1, 2, 3],  # overlaps cue 1 -> trimmed to [2, 3]
                "title": "GPU 解析 JSON",
                "subtitle": "Blackwell 131 GB/s",
                "kw": "131 GB/s",
                "kw2": "未含 PCIe 傳輸",
                "score": 95,
                "socialHook": "Hook 2",
            },
            {
                "num": 3,
                "cueIndices": [4, 5],
                "title": "輝達吃掉全球 EUV",
                "subtitle": "HBM 佔 58% 曝光",
                "kw": "EUV 產能",
                "kw2": "HBM 成瓶頸",
                "score": 91,
                "socialHook": "Hook 3",
            },
        ]
        selected = normalize_llm_stories(raw, cues, top_n=3)
        self.assertEqual(len(selected), 3)
        self.assertEqual(selected[0]["title"], "GPU 解析 JSON")
        self.assertEqual(selected[0]["cueIndices"], [2, 3])
        self.assertEqual([item["rank"] for item in selected], [1, 2, 3])

    def test_parse_rss_and_agent_markdown_and_manifest(self) -> None:
        rss = """<rss><channel><item>
        <title>2026-12-28 測試</title>
        <link>https://podcast.david888.com/post/2026-12-28</link>
        <enclosure url="https://r2.david888.com/2026/12/28/production/hacker-news-2026-12-28.mp3" type="audio/wav" length="100"/>
        </item></channel></rss>"""
        eps = parse_rss_episodes(rss)
        self.assertEqual(len(eps), 1)
        self.assertEqual(eps[0]["date"], "2026-12-28")

        md = "# 2026-12-28 測試\n\n## Summary\n摘要內容\n\n## References\n- [Ref 1](https://example.com/1)\n"
        parsed_md = parse_agent_markdown(md)
        self.assertEqual(parsed_md["title"], "2026-12-28 測試")
        self.assertEqual(parsed_md["references"][0]["title"], "Ref 1")

        prefix = build_video_prefix("2026-12-28", "hacker-news")
        manifest = build_manifest(
            date_str="2026-12-28",
            variant="hacker-news",
            episode_title="2026-12-28 測試",
            prefix=prefix,
            planner_source="fallback",
            shorts=[
                {
                    "num": 1,
                    "rank": 1,
                    "title": "測試標題",
                    "subtitle": "測試副標",
                    "kw": "關鍵字",
                    "kw2": "副關鍵字",
                    "socialHook": "貼文",
                    "file": "story01.mp4",
                    "cover": "story01-cover.jpg",
                    "durationSec": 55.2,
                    "sizeBytes": 123456,
                    "width": 1080,
                    "height": 1920,
                    "speed": 1.5,
                    "startSec": 0.0,
                    "endSec": 85.0,
                }
            ],
        )
        self.assertEqual(manifest["topN"], 1)
        self.assertEqual(manifest["shorts"][0]["videoKey"], "videos/2026/12/28/hacker-news/story01.mp4")


if __name__ == "__main__":
    unittest.main()
