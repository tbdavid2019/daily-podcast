# DAVID888 Daily 影片自動化管線

將 `podcast.david888.com` 每日節目自動精選 **Top 3 焦點故事**，渲染成 1080×1920 直式短影音卡片（1.5× 語速、逐句字幕、品牌 QR 與封面圖），並上傳至 Cloudflare R2（`r2.david888.com`）直接顯示於單集網頁內。

## 目錄結構

- `run_pipeline.py` — 主控腳本（抓取 VTT／音訊 → 故事規劃 → 渲染 → 上傳 R2 與 `manifest.json`）
- `plan_stories.py` — LLM 自動切段與精選 Top N（含無金鑰時的確定性備援）
- `render_stories.py` — 1080×1920 直式卡片渲染（2026-12-26 定版規格）
- `render_full.py` — 1920×1080 整集橫式影片渲染（搭配 `--include-full`）
- `common.py` — VTT 解析、中英混排斷行、字型快取與下載工具
- `assets/` — 左上 `logo-512.png` 與底部 `qr-podcast.png`

## 本機測試（僅渲染不上傳）

```bash
pip install -r video-pipeline/requirements.txt
python3 video-pipeline/run_pipeline.py --date 2026-12-28 --top-n 3 --skip-upload
```

## GitHub Actions 必要 Secrets / Variables

Workflow 檔案位於 `.github/workflows/render-videos.yml`，支援：
- `PodcastAudioWorkflow` 完成後透過 `repository_dispatch` (`render-episode-videos`) 自動觸發
- 每日備援排程（`cron: '15 1 * * *'`）
- 手動 `workflow_dispatch`

請於 GitHub Repository Settings → Secrets and variables → Actions 設定：

1. **上傳 R2（二選一，建議方案 A）**：
   - **方案 A（R2 S3 API 直傳，推薦）**：
     - Secret `R2_ACCESS_KEY_ID`
     - Secret `R2_SECRET_ACCESS_KEY`
     - Variable `CLOUDFLARE_ACCOUNT_ID`（未設定時預設 `379570860738dd1757ba7f67ef2bdffe`）
     - Variable `R2_BUCKET`（未設定時預設 `hacker-news`）
   - **方案 B（透過 Generation Worker `/videos/upload`）**：
     - Secret `API_SECRET_TOKEN`
     - Variable `WORKER_URL`（例如 `https://daily-podcast-worker.<subdomain>.workers.dev`）
2. **LLM 自動挑選最強 3 篇與撰寫大字關鍵字（選用，未設定會自動改用備援規則）**：
   - Secret `LLM_API_KEY`
   - Variable `LLM_API_BASE`（預設 `https://llm.glsoft.ai/v1`）
   - Variable `LLM_MODEL`（預設 `group/do`）
3. **音訊完工即時觸發 Action（選用，設定於 Generation Worker）**：
   - 於 Worker 設定 secret `GITHUB_DISPATCH_TOKEN`（具備 `tbdavid2019/daily-podcast` Actions / Contents write 權限的 Fine-grained PAT）。
