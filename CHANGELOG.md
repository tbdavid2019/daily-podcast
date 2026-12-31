# 更新日誌 (Changelog)

本專案的所有更新歷史紀錄。最新的變更會排在最上方。

## [2026-12-31] 修復長篇音檔超過 Free Plan 50 Subrequest 上限與補產今日音檔／影片

- **新增 `PodcastAudioWorkflow` 跨實例接續機制 (`workflow/audio.ts`、`workflow/efficiency.ts`、`workflow/types.ts`、`worker/workflow-security.ts`)**：
  - 排查 `2026-12-31` 中文版因對話達 59 段（12 批），在執行第 11 批（第 51 段 TTS 請求）時於 `create audio batch 11-1` 觸發 `Too many subrequests by single Worker invocation` 中止，連帶造成 RSS 與 Top 3 影片皆無法產出之問題。
  - 引入 `planAudioBatchRange()` 與 `parseAudioBatchDurations()`，將單一 `PodcastAudioWorkflow` 實例的合成上限鎖定為 `MAX_BATCHES_PER_AUDIO_INSTANCE = 6`（最多 30 段 TTS 請求），超過時透過 `HACKER_NEWS_AUDIO_WORKFLOW` 搭配確定性續接 ID（`buildAudioContinuationInstanceId()` + `createIdempotentWorkflowInstance()`）自動接續下一個 Workflow 實例，並沿用 `rootInstanceId` 共用 R2 暫存與分段合併權限；最終分段合併前先自 R2 `head` 讀取前段 `segmentDurationsMs`，完整保留毫秒級逐字稿時間軸、`publish final audio metadata` 與影片派送。
  - 擴充 `tests/workflow-efficiency.test.ts` 與 `tests/workflow-security.test.ts` 驗證批次切分、時間軸詮釋資料驗證與續接 ID 確定性。

## [2026-12-29] 整合 Top 3 直式短影音自動化管線與單集網頁播放器

- **新增自動化影片渲染管線 (`video-pipeline/`、`.github/workflows/render-videos.yml`)**：
  - 將 `render_stories3.py` 與 `render_full.py` 重構為參數化 CLI 管線（`video-pipeline/run_pipeline.py`、`plan_stories.py`、`render_stories.py`、`render_full.py`、`common.py`），保留 2026-12-26 定版直式卡片規格（1080×1920、Pantone Orange 021 C 漸層、NotoSansTC 粗體、1.5× 語速逐句字幕、品牌 Logo 與 QR 底帶）。
  - 預設自動解析 `transcript.vtt` 與 `/agent-markdown/post/{date}`，挑選最強 **Top 3** 焦點新聞渲染 3 支直式短片與封面圖（可選 `--include-full` 產出 16:9 整集影片），並於 `video-pipeline/tests/test_pipeline.py` 補齊單元測試。
  - 新增 GitHub Actions `.github/workflows/render-videos.yml`（支援 `repository_dispatch`、`workflow_dispatch` 與每日備援排程），將成品與 `manifest.json` 直接上傳至 Cloudflare R2（支援 R2 S3 API 與 Generation Worker `/videos/upload`），避開 GitHub Artifacts 500 MB 上限。
- **單集網頁整合與 Worker 觸發 (`lib/videos.ts`、`components/episode-videos.tsx`、`components/article-card.tsx`、`app/post/[date]/page.tsx`、`app/post/[date]/[variant]/page.tsx`、`app/static/[...path]/route.ts`、`worker/index.ts`、`workflow/audio.ts`)**：
  - 單集頁面透過 R2 內部讀取 `videos/{YYYY}/{MM}/{DD}/{variant}/manifest.json`（零額外外部 subrequest），於文章頁頂部顯示 **今日精選 3 則焦點短影音** 播放器（支援原生 MP4 串流、封面圖、一鍵複製社群貼文與 MP4 下載）。
  - `worker/index.ts` 新增受 `API_SECRET_TOKEN` 保護的 `POST /videos/upload` 串流上傳端點；`PodcastAudioWorkflow`（`workflow/audio.ts`）於音訊發布後可選配透過 `GITHUB_DISPATCH_TOKEN` 非阻塞觸發影片渲染，並於 `tests/videos.test.ts` 驗證清單解析與路徑防呆。

## [2026-12-29] 修正 CI 覆寫回全球 Workflow 與舊模型問題、修復 LLM 幽靈 Fallback 擴增

- **修復 `createLlmConfigs()` 幽靈備援通道擴增與重複設定 (`workflow/llm.ts`、`tests/llm-fallback.test.ts`)**：
  - 當 `primary` 指向 Google 端點時，未設定任何欄位（金鑰／端點／模型）的 `LLM_FALLBACK_1..10` 槽位不再自動繼承 Google URL 與 `GEMINI_DECISION_API_KEY`／`GEMINI_TTS_API_SECRET` 而憑空產生 10 組重複通道，避免失敗時連打外部請求打爆 Free Plan 50 次 subrequest 上限；並對完全相同的 `(baseUrl, apiKey, model, thinkingModel)` 進行去重。
- **CI 部署防呆與同步 `WORKER_WRANGLER_JSONC` (`.github/workflows/quality-gate.yml`、`tests/build-gate.test.mjs`)**：
  - 排查 `2026-12-29` 未產出與前幾日改回全球節點之根本原因，確認係 `Deploy Generation Worker` 所使用的 GitHub Secret `WORKER_WRANGLER_JSONC` 仍留存舊版設定，每次 `main` 推送皆覆寫回全球版 `daily-podcast-workflow`／`daily-podcast-audio-workflow` 與 `models/gemini-flash-latest`。
  - 於 `quality-gate.yml` 新增部署前強制檢核：必須綁定 `daily-podcast-workflow-us` 與 `daily-podcast-audio-workflow-us`（`jurisdiction: "us"`）且具備 `LLM_PRIMARY_BASE_URL` 才允許部署；同步更新 GitHub Secret `WORKER_WRANGLER_JSONC`、重新部署 Generation Worker 並補產 `2026-12-29` 節目。

## [2026-12-20] 字型子集化與排版優化、RSS 精簡 Catalog 重建與文件對齊

- **字型子集化與本文字型順序調整 (`public/fonts/GenJyuuGothic-Medium.woff2`、`app/layout.tsx`、`app/globals.css`、`tailwind.config.ts`、`components/comments.tsx`)**：
  - 以 `pyftsubset` 將 `GenJyuuGothic-Medium.woff2` 子集化為 Big5 常用繁體中文第一字面 + ASCII + Latin-1 + CJK 標點／常用符號與專案 UI 字元（6,089 codepoints），檔案大小由 **3.4 MB 降至 1.3 MB（-62%）**。
  - 將 `GenJyuuGothic` 與 `JetBrainsMono` 設為 `preload: false` 避免阻斷 LCP，並將內文與 UI `sans` 字型調整為比例字型優先，`JetBrainsMono` 專用於 `font-mono`（程式碼、時間戳與數據欄位）。
- **RSS 90 天重建改讀精簡 Catalog 索引 (`workflow/efficiency.ts`、`lib/content.ts`、`lib/rss.ts`、`workflow/index.ts`、`workflow/audio.ts`)**：
  - `EpisodeCatalogEntry` 新增可選精簡 `stories` 欄位（僅保留 `title`、`url`、`hackerNewsUrl`，上限 20 筆）並於文稿存檔、回填與音訊發布時同步寫入，維持舊格式完全向下相容。
  - `buildRssFeedResponse()` 改為優先讀取單一 `catalog:{env}:{variant}:episodes`（1 次 KV read）取代一次載入 90 份完整 script JSON；未 seeded 或缺漏日期僅執行受控 fallback（上限 12 筆 `getArticleByDate()`），若有缺漏則套用 60 秒短 TTL 避免長快取不完整 RSS。
- **文件漂移修正 (`README.md`、`docs/CONFIG-GUIDE.md`)**：
  - 對齊 `README.md` 的自架 Markdown Reader 節點（`2md.david888.com`／`2md.glsoft.ai`）、Plan B 雙軌策展與 4 層決策引擎、Cron 時區、`llm.glsoft.ai/v1` 主節點、`gemini-3.8-flash-lite-tts`（`Sadaltager`／`Leda`）、TTS 表格去重與 `pnpm test:sources`。
  - 對齊 `docs/CONFIG-GUIDE.md` 的 `keepDays = 60`／`rssDays = 90`／`sitemapDays = Infinity`、`NEXT_STATIC_HOST = https://r2.david888.com` 及 `AUDIO_SPEED` 各家支援說明。

## [2026-12-20] Impeccable 前端品質稽核與 EGM 架構／安全／Free Plan 盤點修復

- **安全性與 Credential 防護 (`workflow/llm.ts`、`worker/index.ts`、`worker/workflow-security.ts`)**：
  - `createLlmConfigs()` 改以 `URL.hostname` 驗證 `generativelanguage.googleapis.com`，並防止 `LLM_FALLBACK_{n}_BASE_URL` 指向不同主機時靜默轉傳 `primaryApiKey`。
  - `/script` 端點補上 `GET`/`HEAD` 方法限制、`WWW-Authenticate` 標頭與嚴格日曆日期驗證（`isValidCalendarDate`），並將 `TIMEZONE_OFFSET` 限縮於 `[-12, 14]`。
  - `/workflow` 在建立或取得 Workflow 實例後若 `instance.status()` 暫時失敗，改回傳 `details: null` 而非 `503`，避免呼叫端誤判並以新 `Idempotency-Key` 重送付費任務。
- **Workflow 可靠度與 Cloudflare Free Plan 預算隔離 (`workflow/utils.ts`、`workflow/script-parser.ts`、`workflow/tts.ts`、`workflow/audio.ts`、`workflow/decision.ts`、`workflow/index.ts`)**：
  - `getContentFromReaderBatch()` 優先依正規化 URL 對應回傳內容，避免批次節點跳過或重排時錯配新聞內容。
  - `parseStoryDossiersById()` 依 `<story-dossier id="...">` 屬性映射 Evidence Dossier，防止 LLM 漏寫單則時交叉污染共用 R2 檔案。
  - `getAllStories()` 改以 lazy thunk 先跑 `hacker-news` 再並行其餘來源，確保同時對外連線不超過 6 條；`getContentFromReader()` 將 `clearTimeout` 移至 `finally` 涵蓋 `response.text()`；Reddit RSS 補上 15 秒 timeout。
  - `minimaxTTS()` 修正 `new Blob([buffer.buffer])` 共享記憶體池洩漏風險並補上 timeout；`edgeTTS()` 支援將倍率型 `AUDIO_SPEED`（如 `1.3`）轉換為百分比格式（`+30%`）並加上 timeout。
  - `geminiTTS()` 支援跳過同 invocation 內已觸發 `401/403/429` 的 config ID、處理回應中前置非音訊 part 與既有的 `RIFF` header，並修正單槽與編號槽 ID 衝突與 dedupeKey（納入 `model`）；`PodcastAudioWorkflow` 調整為每批次（≤5 段）即 `step.sleep` 切段。
  - `workflow/decision.ts` 修正 `CLEF_ENABLED=false` 不再阻斷其他已設定的決策層；`sanitizeLenientJson()` 僅於字串外移除尾端逗號。
  - `workflow/index.ts` 在來源抓取與決策之間補上 `step.sleep`，修正快取命中 log 比對錯誤、`todayTopics` 補齊 `source` 比對條件與回填註解數量。
- **快取、RSS、靜態音訊與播放器狀態強化 (`lib/rss.ts`、`lib/web-cache-policy.ts`、`lib/playback-storage.ts`、`lib/playback-share.ts`、`app/static/[...path]/route.ts`、`public/sw.js`、`lib/utils.ts`、`components/audio-player-context.tsx`)**：
  - `lib/rss.ts` 於 `NEXT_STATIC_HOST` 無效或空值時改用 `baseUrl`，且任一 R2 `head()` 發生錯誤時不套用 7 天長快取。
  - `lib/web-cache-policy.ts` 對齊 `proxy.ts` 之 `Accept: text/markdown;q=0` 判斷；`app/static/[...path]/route.ts` 針對超出範圍的 Range 請求回傳 `416`。
  - `lib/playback-storage.ts` 驗證 JSON 結構、改採 immutable clone 與上限 180 筆修剪；`lib/playback-share.ts` 在 Clipboard API 拒絕時改走 textarea fallback 並鉗位 `start >= 0`；`public/sw.js` 補上離線快取 miss 的 HTML fallback。
  - `AudioPlayerProvider` 保留 `updateCurrentEpisode` 播放進度、於 `play()` 失敗時清除 `isLoading`、錯誤重試時重載音訊、移出 `setIsMuted` updater 內副作用、延遲未顯示時的 `audio.src` 設定，並補上 `MediaSession` `playbackState` 與 `setPositionState`。
- **Impeccable 前端體驗、無障礙與雙語一致性修復 (`app/`、`components/`)**：
  - 補齊 `app/not-found.tsx`、`app/error.tsx`、`app/global-error.tsx`、`app/loading.tsx` 與首頁空狀態；將 `/docs/api` 改以 `renderArticleMarkdownHtml()` 渲染於 `.glass` 卡片內。
  - 修正 `SiteFooter` 被固定底部播放列遮擋（加入 `viewportFit: 'cover'` 與安全距離 `pb`）、統一行動版水平 `px-4` 邊距、將 `BgToggle` 移入 `SiteHeader` 解決與分享列重疊，並於行動版播放列開放關閉按鈕與錯誤提示。
  - 修正多處 WCAG 對比度（`amber-700`/`amber-800`/`emerald-700`/`zinc-600`）、將 `aria-label` 正確傳遞至 Radix `SliderPrimitive.Thumb`、補齊 skip link／`<aside>` 地標／`BgToggle` 與 RSS 按鈕無障礙名稱、`VolumeControl` `pointercancel`/`blur` 清理、倍速選單 `Escape` 與方向鍵操作、`prefers-reduced-motion` 與瀏覽器表面（selection / caret / scrollbar / `:focus-visible`）樣式。
  - 修正 `Comments` 以非 React 托管容器管理 `#garrul`、穩定 `canonicalUrl`、防護無效日期並加上載入失敗提示；`BingBackground` 加入 `sessionStorage` 快取、timeout、`onError` 回退、`alt=""` 並移除動態縮放上層的全螢幕 `backdrop-blur-sm`；`GoogleAd` 防止 Strict Mode 重複 push 並略過隱藏欄位。
  - 補齊 `SyncTranscript`、`Pagination`、`BgToggle`、`GlobalBottomPlayer`、`SiteFooter` 的英文版文案一致性，修正 `ArticleCard` 分享錯誤紅字／`text-base`／Lucide `AlertTriangle` 與僅於內頁啟用 `sticky` header；修正 `/post/[date]` 與 `/post/[date]/[variant]` 的 canonical URL、英文版作者名稱與日期防護。
- **文件與倉庫清理 (`AGENTS.md`、`docs/`、`reddit_test.json`)**：
  - 修正 `AGENTS.md`、`docs/SECURITY.md`、`docs/soundon-integration.md` 等文件漂移並移除根目錄遺留的 `reddit_test.json`。

## [2026-12-14] 更新 Garrul 留言板後端位址

- **更換留言嵌入端點 (`components/comments.tsx`、`tests/comments.test.ts`)**：
  - 將 `GARRUL_API` 與 `GARRUL_SCRIPT_SRC` 由舊的 `https://garrul.ai360.workers.dev` 更新為新的 Cloudflare Worker 實例 `https://garrul.raspy-salad-a4b7.workers.dev`。

## [2026-12-07] 切換主 LLM 端點至 `llm.glsoft.ai/v1`、補齊 Fallback 與 US 區域綁定並隔離 Dossier Subrequest 預算

- **更換主 LLM 代理端點 (`workflow/llm.ts`、`worker/wrangler.example.jsonc`、`worker/.env.production.example`、`tests/llm-fallback.test.ts`)**：
  - 因 `https://llm.aiurl.tw/v1` 停用，將 `DEFAULT_LLM_BASE_URL` 與範本 `LLM_PRIMARY_BASE_URL` 更新為 `https://llm.glsoft.ai/v1`。
- **排查 `2026-12-07` 未產出與 LLM Fallback 失效原因，同步生產設定 (`worker/wrangler.jsonc`)**：
  - 發現 `worker/wrangler.jsonc` 仍殘留舊版 `OPENAI_BASE_URL`（Google）與 `models/gemini-flash-latest`，未配置 `LLM_PRIMARY_*` 與 `LLM_FALLBACK_1_*`，導致 Primary 與 Fallback 1 雙雙繼承並打向同一個 Google 端點而同時撞上 `HTTP 429` 配額上限；同時 Workflow 綁定也回退為非 US 版本。
  - 已對齊 [worker/wrangler.example.jsonc](worker/wrangler.example.jsonc) 補回 `LLM_PRIMARY_BASE_URL`（`https://llm.glsoft.ai/v1` / `group/do`）、`LLM_FALLBACK_1_*`（Google `gemini-4-hydrogen`）、`GEMINI_TTS_MODEL`（`gemini-3.8-flash-lite-tts`）、決策引擎變數與 `daily-podcast-workflow-us` / `daily-podcast-audio-workflow-us`（`jurisdiction: "us"`）。
- **切斷抓取、寫入與下游觸發階段之 Subrequest 累計 (`workflow/index.ts`)**：
  - 在 `get story content` 迴圈每 6 篇、`extract evidence dossier batch` 前、`save script to kv` 前，以及 `trigger audio workflow` 前皆加入 `step.sleep` 切段，並將 `save script to kv` 單次歷史 Catalog 回填上限由 20 筆調降為 10 筆，徹底防止各階段合計突破 Free Plan 單次 Worker invocation 的 50 個 subrequest 上限（解決 `trigger audio workflow` 出現 `Too many subrequests`）。
- **多層 LLM Fallback 錯誤透視 (`workflow/llm.ts`、`tests/llm-fallback.test.ts`)**：
  - 修正 `runWithLlmFallback()` 在多組 provider 全部失敗且最後一個錯誤訊息非空時只拋出 `lastError` 的問題，改為彙整所有層級（如 `[primary:group/do] ... | [fallback-1:gemini-3.8-flash] ...`）的失敗原因，避免遮蔽 Primary 節點真實錯誤。
- **將 Fallback 1 模型由 `gemini-4-hydrogen` 切回 `gemini-3.8-flash` (`worker/wrangler.example.jsonc`、`worker/wrangler.jsonc`)**：
  - 實測 `llm.glsoft.ai/v1` 主節點 `group/do` 目前回傳 `HTTP 503`（`Antigravity (local agy CLI): agy CLI not found on this machine`），且 `gemini-4-hydrogen` 在長腳本步驟（`generate podcast script`）於 Google OpenAI 相容端點容易在思考階段靜默逾時回傳 `Empty SSE completion stream`；將 `LLM_FALLBACK_1_MODEL` 與 `LLM_FALLBACK_1_THINKING_MODEL` 改為 `gemini-3.8-flash` 以確保腳本生成穩定完成。

## [2026-12-05] 更換自架 Markdown 擷取節點為 `2md.david888.com` 與 `2md.glsoft.ai`

- **調整自架 Markdown Reader 節點清單與批次端點 (`workflow/utils.ts`)**：
  - 將 `SELF_HOSTED_MARKDOWN_NODES` 由 `2md.aiurl.tw`、`2md.glsoft.ai`、`create360.ai` 更新為 `https://2md.david888.com`（Primary）與 `https://2md.glsoft.ai`（Secondary）。
  - 將 `PRIMARY_READER_BATCH_URL` 更新為 `https://2md.david888.com/v1/batch`。
- **同步更新測試與文件 (`tests/workflow-efficiency.test.ts`、`tests/reddit.test.ts`、`README.md`)**：
  - 更新單元測試斷言與 README 內容來源說明，確保不再依賴 `2md.aiurl.tw` 與 `create360.ai` 作為文章擷取節點。

## [2026-11-24] 鎖定 Workflow 執行區於美國 (`jurisdiction: "us"`)、支援 Gemini TTS 自訂端點並補產 2026-11-23 音訊

- **排查 `2026-11-23` RSS 缺集原因**：
  - 檢查 `daily-podcast-audio-workflow` 執行紀錄，確認 `2026-11-23` 中、英文版音訊任務皆因 Cloudflare 動態調度至 Google Gemini API 不支援之邊緣地區節點，於 `create audio batch 1-1` 收到 `400 FAILED_PRECONDITION: User location is not supported for the API use.` 而中止，導致 R2 缺檔並觸發 [lib/rss.ts](lib/rss.ts) 過濾機制。
- **Workflow 執行區域鎖定美國 (`worker/wrangler.example.jsonc`、`worker/wrangler.jsonc`)**：
  - 由於 Cloudflare Workflows 的 `jurisdiction` 僅能於建立時指定、無法原地修改既有 Workflow，將 `HACKER_NEWS_WORKFLOW` 與 `HACKER_NEWS_AUDIO_WORKFLOW` 改綁定至新建的 `daily-podcast-workflow-us` 與 `daily-podcast-audio-workflow-us`（設定 `"jurisdiction": "us"`），確保後續每日排程與觸發均在美國機房執行並維持單一 Gemini TTS 音色（不切換至 OpenAI TTS）。
- **Gemini TTS 代理端點與地區錯誤偵測 (`workflow/tts.ts`、`workflow/audio.ts`)**：
  - 新增 `GEMINI_TTS_BASE_URL`、`GEMINI_TTS_FALLBACK_BASE_URL` 與 `GEMINI_TTS_FALLBACK_{1..5}_BASE_URL` 支援（預設仍為 `https://generativelanguage.googleapis.com/v1beta`），並支援未另設槽位金鑰時繼承主金鑰搭配備援端點。
  - 新增 `isGeminiLocationUnsupportedError` 偵測 `400` 地區封鎖錯誤；在多端點備援設定下會跳過同一個受限 `baseUrl` 的其餘金鑰並嘗試不同 `baseUrl` 槽位。
- **測試與線上驗證**：
  - 擴充 [tests/tts-fallback.test.ts](tests/tts-fallback.test.ts) 與 [tests/workflow-efficiency.test.ts](tests/workflow-efficiency.test.ts)，`pnpm check` 與 `pnpm build` 全數通過。
  - 已部署 `daily-podcast-worker`（確認 `daily-podcast-workflow-us` 與 `daily-podcast-audio-workflow-us` 上線），並完成 `2026-11-23` 中／英文版音訊補跑、R2 檔案、`transcript.vtt` 毫秒時間軸及 `rss.xml`／`rss-en.xml` 收錄驗證。

## [2026-11-20] TRIZ #1–#4 全棧演進、原生 SSE 串流架構與線上端到端實測驗證

- **原生 SSE 串流取代 AI SDK 串流（解決 HTTP 524 與 Free Plan 10ms CPU 上限，`workflow/llm.ts`、`workflow/index.ts`）**：
  - 線上實測抓出 `create blog content` 在非串流 `generateText` + `'thinking'` 模式下等待首字元超過 Cloudflare Proxy 100 秒上限而雙雙回傳 `HTTP 524`，而改用 AI SDK `streamText` 後又因 `@ai-sdk/openai` + Zod 逐 chunk 解析在 4,000 chunk 下消耗 `5,097.8 ms` CPU，觸發 Cloudflare Free Plan 10ms CPU 超限。
  - 新增輕量原生 SSE 客戶端 `streamOpenAiChatCompletion`（4,000 SSE chunk 本地實測 `5.8 ms`），直接以 `fetch` + `TextDecoder` 讀取串流、跳過純 `reasoning_content` chunk 之 `JSON.parse`，並將 `create blog content` 切回 `'standard'` 模型（直接消化已萃取的 Evidence Dossier）。
  - 移除 `workflow/llm.ts` 與 `workflow/index.ts` 對 `ai` / `@ai-sdk/openai` 之執行期依賴，使 Generation Worker 部署體積由 `433.69 KiB`（gzip）降至 `283.03 KiB`、啟動時間由 `41 ms` 降至 `26 ms`。
- **TRIZ #1 毫秒級逐字稿時間軸（`dialogueTimings`）**：
  - [workflow/audio.ts](workflow/audio.ts) 與 [workflow/audio-multipart.ts](workflow/audio-multipart.ts) 於 TTS 批次合成階段記錄每句音訊的精確長度 `segmentDurationsMs`，於最後合併發布時回寫 `dialogueTimings` 與 `audioDurationSec`。
  - [lib/transcript.ts](lib/transcript.ts) 與 [components/sync-transcript.tsx](components/sync-transcript.tsx) 優先以精準時間軸產生 WebVTT / SRT 與驅動網頁同步高亮及點擊跳轉，保留字數比例估算作為舊集數向下相容回退。
- **TRIZ #2 共享 Evidence Dossier 與單次 `<intro>` 生成**：
  - [workflow/index.ts](workflow/index.ts)、[workflow/prompt.ts](workflow/prompt.ts) 與 [workflow/script-parser.ts](workflow/script-parser.ts) 改採分批提煉每則新聞的結構化 Evidence Dossier 並持久化至 R2，讓 `generate podcast script` 在單次 XML 輸出同時產出 `<title>`、`<intro>` 與 `<turn>`（僅於缺少或過短時才走 `create intro content` 備援）。
- **TRIZ #3 Seeded 輕量 Catalog 索引與漸進回填**：
  - [workflow/efficiency.ts](workflow/efficiency.ts)、[lib/content.ts](lib/content.ts)、[workflow/index.ts](workflow/index.ts) 與 [workflow/audio.ts](workflow/audio.ts) 引入 `EpisodeCatalogIndex`（`catalog:{env}:{variant}:episodes`）；僅於 `seeded: true` 時啟用首頁單次 KV 讀取，未完成前由日期索引受控分頁降級並每次漸進回填最多 20 筆既有集數。
- **TRIZ #4 全棧角色註冊表（`lib/cast-registry.ts`）**：
  - 統一管理主持人與來賓識別字、顯示名稱、TTS 聲音參數與 UI 徽章樣式，貫穿 [workflow/script-parser.ts](workflow/script-parser.ts)、[workflow/tts.ts](workflow/tts.ts) 與 [components/sync-transcript.tsx](components/sync-transcript.tsx)。
- **安全防護、Web 路由去重與依賴瘦身**：
  - 收緊 [worker/index.ts](worker/index.ts) `/script` 與 `/workflow` Bearer 驗證、`--force` 重跑期間保留既有 `scriptKey` 直至新內容原子覆寫；統一 [lib/rss.ts](lib/rss.ts)、修復 Agent Markdown / MCP（[lib/mcp-server.ts](lib/mcp-server.ts)）指向 R2 音檔 URL、修正文章頁 `canonical` / `og:url` 與 `/en` 語系路徑探索（[lib/discovery.ts](lib/discovery.ts)、`app/sitemap.ts`、`llms.txt`），並清理過時 Edge TTS 文件（`README.md`、`docs/CONFIG-GUIDE.md`）。
  - 完成 Next.js 16 [proxy.ts](proxy.ts) 遷移、[workflow/decision.ts](workflow/decision.ts) Tier 熔斷與超時強化、[lib/markdown.ts](lib/markdown.ts) 伺服器端 Markdown 預渲染、重元件動態載入、冗餘依賴與殘留檔案清理（包含移除 `worker-configuration.d.ts` 與 `worker/static/audio.html`），達成 ESLint 0 error / 0 warning 與 OpenCode + Codex + OMP 三方審查收斂。
- **測試與線上驗證**：
  - 擴充 [tests/llm-fallback.test.ts](tests/llm-fallback.test.ts)、[tests/transcript.test.ts](tests/transcript.test.ts)、[tests/workflow-efficiency.test.ts](tests/workflow-efficiency.test.ts)、[tests/web-cache-policy.test.ts](tests/web-cache-policy.test.ts)、[tests/decision.test.ts](tests/decision.test.ts) 等單元測試，`pnpm check` 與 `pnpm build` 全數通過。
  - `2026-11-20` 中文版已完成正式環境端到端全鏈路實測（`podcast-script-20261120-a6f724179d2e537204d61df4d1c7fc82` 與 `podcast-audio-child-131be2a93cb0245ff60ba35c48a8dd6e` 皆 `Completed`），線上確認 `/post/2026-11-20`、`transcript.vtt` 毫秒時間軸（`00:00:00.000 --> 00:00:33.400` 等）與 R2 音檔（`73,357,484` bytes）正常運作。

## [2026-11-19] 重構腳本生成 Harness 為可擴充多人 XML 標記協議，並修復 LLM 錯誤觀測盲區

- **可擴充多人主持／來賓 XML 腳本協議 (`workflow/script-parser.ts`、`workflow/prompt.ts`)**：
  - **淘汰長對話 JSON 序列化炸彈**：將 `generate podcast script` 輸出格式由 JSON 改為 `<title>...</title>` 搭配 `<turn speaker="...">...</turn>` 標記協議，台詞內自由出現雙引號、冒號、程式碼與換行皆不再造成解析失敗，並保留對 JSON（含未跳脫換行、尾隨逗號、截斷搶救）與純文字主持人格式的向下相容。
  - **角色註冊表與多人擴充架構**：引入 `PodcastSpeakerProfile` 與 `DEFAULT_PODCAST_CAST` 註冊表（支援 `id`、`name`、`aliases`、`voiceRole`、`voiceId`），未來若加入第三位以上主持人或特別來賓，只需擴充 `cast` 清單或啟用 `allowDynamicSpeakers` 即可無縫解析，無須改寫協議與解析器。
  - **品質防呆門檻 (Harness Gate)**：解析階段強制驗證最低段數（`minTurns`）與多主持人發言檢查（`requireMultipleSpeakers`），確保異常單人獨白或過短輸出能自動觸發 Fallback。
- **修復 Cloudflare `workerd` `<none>` 錯誤盲區與 LLM 歸屬追蹤 (`workflow/llm.ts`、`workflow/index.ts`)**：
  - 修正 Cloudflare Workers HTTP/2 回應將 `statusText` 設為字面字串 `"<none>"` 導致錯誤細節被遮蔽的問題，並支援解析 Google 陣列錯誤回應 `[{ error: { message } }]`；當所有通道皆失敗時，改拋出包含每個節點 HTTP 狀態碼與回應預覽的完整摘要錯誤。
  - 於 `generate podcast script` 步驟與 Workflow 最終回傳結果直接記錄實際產出的 `llmProvider`、`llmModel`、`parseFormat` 與 `speakers`。
- **測試與線上驗證**：
  - 新增與擴充 [tests/script-parser.test.ts](tests/script-parser.test.ts) 與 [tests/llm-fallback.test.ts](tests/llm-fallback.test.ts)，涵蓋 XML 協議、三人主持／動態來賓、破損 JSON 修復與 `<none>` 錯誤展開。
  - `2026-11-19` 中、英文雙語節目（腳本、音訊、網頁與 `/rss.xml`、`/rss-en.xml`）皆已透過新版 XML Harness 一次跑通上線。

## [2026-11-18] 修復腳本生成串流逾時、補齊 TPM 冷卻窗口並切換 Fallback 1 為 `gemini-4-hydrogen`

- **腳本生成串流化與速率冷卻 (`workflow/index.ts`、`workflow/efficiency.ts`)**：
  - 移除已棄用且在第三方相容端點易踩 `strict: true` 雷區的 `generateObject`，改以 `streamText` 搭配 `onError` 串流讀取，降低長腳本生成期間連線靜默逾時風險。
  - 在 `summarize all stories` 與 `generate podcast script` 之間新增 65 秒 `step.sleep` 冷卻窗口，並將 `AI_STEP_CONFIG.retries.delay` 調整為 `'65 seconds'`，避免連續兩次全文輸入撞破 60 秒 TPM 配額。
- **LLM 備援鏈清理與模型切換 (`worker/wrangler.example.jsonc`)**：
  - 移除 Cloudflare Worker 殘留的幽靈 Secret `LLM_FALLBACK_2_API_KEY`（避免未設端點時重複打回 Primary 網關）。
  - 將 Google 官方端點 Fallback 1 模型由 `gemini-3.8-flash` 切換為 `gemini-4-hydrogen`，順利完成 `2026-11-18` 中、英文版節目補產與發布。

## [2026-11-12] 全面清除弱智模型與防禦腔調：全面鎖定 Gemini 3.8 Flash，根除 GPT 式「不能、不代表、素材未提供」官僚說教腔

- **徹底清理模型池 (Purge Subpar & Weak Models)**：
  - **嚴格禁用弱智模型**：全面移除 `gemini-2.5`、`group/lite` (`gpt-6-luna`)、`group/talk` 等產生膚淺、說教與官僚套話的模型。
  - **精準雙軌 Gemini 3.8 Flash**：
    - **Primary**：`https://llm.aiurl.tw/v1`，模型 `group/do`（Magpie 映射為 `antigravity/gemini-3.8-flash`）。
    - **Fallback 1**：Google 官方直連 `https://generativelanguage.googleapis.com/v1beta/openai/`，模型 `gemini-3.8-flash`。
    - **移除 Fallback 2**：徹底消除二三流模型降級可能造成的品質坍塌與單點故障。
- **播客提示詞全面排毒 (Anti-Slop & Prompt Hardening)**：
  - **嚴禁幕後元語言 (Zero Meta-talk Leakage)**：新增鐵律，絕對禁止在對話中出現「素材」、「這則素材」、「這篇報導沒有說」、「原文沒有提供」、「作者未提及」等幕後工作詞，消滅把缺漏當口播台詞的現象。
  - **根絕官僚防禦性說教腔 (No Bureaucratic Hedging)**：嚴禁連續使用「能...不代表能...」、「不能...」、「不行這樣」、「這不代表...」、「我們不能把...擴寫成那樣」等消極防禦的 GPT 式說教套話，恢復 11/11 般熱情、犀利、深入技術架構與工程權衡的播客水準。
  - **重構主持人生動開場與互動**：Cordelia 與 David 明確開場引導，深入探討底層架構、運作原理與實務痛點，重塑有深度、有火花的專業對話。
- **文章缺漏自動回填保護**：在 `workflow/utils.ts` 中，若原文刮取為空但有 RSS 描述，自動回填為 `<article>` 內容，避免模型因空文章而抱怨「素材未提供內容」。

## [2026-11-12] 重構 LLM 多級備援架構：第一層 aiurl (group/do) + 第二層 Google Gemini 官方 (gemini-3.8-flash) 消除單點故障

- **LLM 多層級容災架構重構 (Multi-Tier LLM Architecture)**：
  - **徹底消除單點故障 (SPOF Elimination)**：全面移除備援層級中的 `aiurl` 網關，備援通道切換為完全獨立的 Google Gemini 官方直連端點。
  - **第一層 (Primary)**：`https://llm.aiurl.tw/v1`，模型 `group/do`（Magpie 映射為 `antigravity/gemini-3.8-flash`）。
  - **第二層 (Fallback 1)**：Google Gemini 官方 OpenAI 相容端點 `https://generativelanguage.googleapis.com/v1beta/openai/`，模型 `gemini-3.8-flash`。
  - **第三層 (Fallback 2)**：Google Gemini 官方 OpenAI 相容端點 `https://generativelanguage.googleapis.com/v1beta/openai/`，模型 `gemini-2.5-flash`（做為 3.8 flash 遇到 Google 尖峰負載時的無縫降級）。
- **Gemini 憑證自動感知與無縫繼承**：
  - 在 `workflow/llm.ts` 中新增 Google 端點感知機制，當 Fallback 端點為 Google Generative Language 時，若未單獨配置 `LLM_FALLBACK_X_API_KEY`，自動繼承環境中的 `GEMINI_API_KEY` / `GEMINI_DECISION_API_KEY` / `GEMINI_TTS_API_SECRET`。
  - Cloudflare Secrets 同步更新 `LLM_FALLBACK_1_API_KEY` 為 Google 官方 Gemini 金鑰。
- **單元測試補齊**：新增跨 Provider 多層級容災與金鑰自動繼承測試，全套測試全數 PASS。

## [2026-11-12] 切換 LLM 主模型為 group/do (Gemini 3.8 Flash)

- **LLM 主模型切換 (Primary LLM Switch)**：
  - 將 Primary LLM 預設模型由 `group/prime` 切換為 `group/do`（在 Magpie 網關對應 `antigravity/gemini-3.8-flash`），具備高效推理與更靈敏的生成表現。
  - 同步更新 `workflow/llm.ts`、`worker/wrangler.jsonc` 及生產環境範本配置。

## [2026-11-12] 接入 Google Gemini Decisions API 作為 Tier 0 決策評分模型

- **整合 Google Gemini Decisions API (Tier 0 Decision Scoring)**：
  - **端點與模型適配**：新增原生 Google Gemini Decisions API 支援（`https://generativelanguage.googleapis.com/v1beta/decisions`，模型：`gemini-decision-1`），採用 `x-goog-api-key` 標頭認證與專用 `decisions-api` 酬載格式。
  - **層級排序調整**：
    - **Tier 0**：`gemini-decisions`（Google Decisions API，毫秒級極速回應、輸出 Tokens 為 0，校準信心度高）。
    - **Tier 1**：`jev-cloud`（TypeSafe Jev Cloud）。
    - **Tier 2**：`clef-primary`（Clef 主節點）。
    - **Tier 3**：`clef-backup`（Clef 備援節點）。
  - **相容與回傳標準化**：支援自動繼承現有 Gemini 金鑰（`GEMINI_DECISION_API_KEY`、`GEMINI_TTS_API_SECRET`、`GEMINI_API_KEY`），並將 Decisions API 回傳的 Token 使用量平滑標準化為 `input_tokens` / `output_tokens` 結構。
  - **自動化測試與健全驗證**：新增 Google Gemini Decisions API 調用格式、認證標頭、序列化酬載與 fallback 順序之單元測試，全套測試全數 PASS。

## [2026-11-12] 修復 LLM 相容端點 404 (AI_APICallError: Not Found) 與完善 Magpie group/prime 部署設定

- **修復 LLM 請求端點路徑缺陷 (OpenAI Compatible Endpoint Fix)**：
  - **根本原因排查**：在 Cloudflare Workflow 的 `summarize all stories` 步驟中，`@ai-sdk/openai` 預設將非 OpenAI 原生模型請求導向了實驗性的 `/responses` 端點，而在 Google、Magpie、Groq 等第三方相容服務上因不支援該路徑而回傳 HTTP 404 `Not Found`。
  - **鎖定 Chat Completions 規範**：在 `workflow/llm.ts` 中將 `getLlmModel` 改用 `client.provider.chat(...)`，強制所有 LLM 調用皆走標準穩定的 `/chat/completions` 端點。
  - **自動清理模型名稱**：新增 `cleanModel` 工具函數，自動濾除模型字串中多餘的 `models/` 前綴，相容各類代理網關。
  - **Fallback 金鑰自動繼承**：在配置 fallback 降級通道時，若未單獨設定金鑰，自動繼承 `LLM_PRIMARY_API_KEY`，確保服務不中斷。
- **完善 Magpie 生產環境配置 (Production Deployment Alignment)**：
  - 同步更新生產環境配置與 Cloudflare Secrets，正式啟用 `https://llm.aiurl.tw/v1` 作為 Primary 端點（模型：`group/prime`），並配置 `group/lite` 與 `group/talk` 作為第一與第二備援。
  - 通過全套測試驗證（`pnpm check` & `pnpm build` 全數 PASS）。

## [2026-11-11] 升級 LLM 預設端點為 Magpie group/prime、重構決策評分模型 (Jev Tier 0) 與社群熱度訊號注入

- **LLM 預設相容模型升級 (Default LLM Provider Migration)**：
  - **廢除過期模型**：全面移除已廢止的 `gpt-4o-mini` 預設值。
  - **接入 Magpie 路由**：在 `workflow/llm.ts` 與配置範本中，將預設 OpenAI Compatible 端點設定為 `https://llm.aiurl.tw/v1`，模型切換為 `group/prime`。
  - **憑證安全防護**：移除非法明文金鑰，嚴格遵守平台安全規範，所有 API 金鑰由 Cloudflare Secrets / 本地環境變數注入。

- **新聞策展評分模型架構優化 (Story Curation Decision System)**：
  - **Jev 雲端決策升級為 Tier 0**：在 `workflow/decision.ts` 中將 TypeSafe Jev Cloud (`jev-latest`) 調整為最高優先級（Tier 0），原有 Clef Primary 與 Clef Backup 順延為 Tier 1 與 Tier 2 備援節點。
  - **提示詞精準化與誤判消除**：
    - 解決舊版提示詞缺乏標題對應導致評分失準之問題，在每題 instructions 中直接嵌入新聞來源標籤與文章標題（例如 `[technews] "台積電宣布2奈米..."`）。
    - 擴充 High suitability 定義，明確將半導體/晶片硬體突破、關鍵資安事件 (CVE/零日漏洞) 納入優質題材，消弭台灣科技新聞被誤判為 PR 宣傳稿的現象。
  - **社群熱度訊號與前言摘要注入**：
    - 在 SystemOne `state` 與評分指令中注入社群點數（Hacker News Points、Reddit Upvotes、GitHub Stars）與留言數（Comments Count）。
    - 擴大 RSS 前言截取長度至 200 字，讓短標題（如 Linus Torvalds 發言）能結合社群真實迴響精準判斷。

- **雙審查機制與邊界強化 (Dual Code Review Hardening)**：
  - 由 OpenCode 與 Codex 雙獨立代理人進行靜態審查與風險稽核。
  - **評分防禦性解析**：修復 SystemOne 回傳 `NaN` 可能導致排序錯亂的缺陷，使用 `Number.isFinite` 並 clamp 於 `[0.0, 1.0]` 範圍。
  - **超時參數透傳**：確保 `customTimeoutMs` 能正確對 `jev-cloud` Tier 0 生效。
  - **GitHub Trending 熱度支援**：將 `story.stars` 正確映射至社群點數計算。
  - **標題防禦性截斷**：加上 `.slice(0, 300)` 避免異常超長標題膨脹 Prompt Tokens。
  - **測試套件擴充**：新增與更新單元測試，全套 101 個測試全數 PASS。

## [2026-11-06] Threads 串文逐篇發布與完整性核對

- **Threads 逐篇發布**：改為先確認主貼，再逐篇回覆串文；已存在的內容會辨識並略過，避免重跑時重複發布。
- **Threads 成功判定**：沿串文頁捲動收集延遲載入的回覆，全部文章貼文都可見後才回報完整成功；提交視窗關閉不再視為串文完成。
- **每日社群重發**：2026-11-06 X 7 則與 Threads 6 則已重發，Threads 串文補齊並確認 6/6；移除重複的 DNS 回覆。

## [2026-11-05] Threads 逐篇改寫、預覽與發稿修正

- **社群文案改寫流程**：新增 `--copy-file`，可載入經文章分析後撰寫的 X 與 Threads 文案；發布前檢查日期、單篇字數與節目連結，dry-run 顯示實際準備發布的文字。
- **Threads 串文發布**：每篇焦點文章獨立成則，修正 Threads 新版頁面上隱藏發文元素被誤選的問題，並改用 `threads.com` 發文頁。
- **每日排程內容規則**：排程改為讀完整文章、挑選五篇並分別提煉文章證據、影響與讀者切角；每日貼文使用「今日」描述，整週回顧才使用「本週」。
- **發文作業**：Threads 已重發 2026-11-02、2026-11-03、2026-11-05 三組改寫串文，各 6 則；2026-11-04 集數頁回傳 HTTP 404，依排程規則跳過。X 維持原狀。

## [2026-10-17] 支援 Apple Podcasts 等全生態逐字稿與網頁版同步字幕效果 (Podcasting 2.0 Transcripts & Web Synchronized Subtitles)

- **Apple Podcasts 與 Podcasting 2.0 全生態逐字稿支援 (Podcasting 2.0 & Apple Podcasts Transcripts)**：
  - **解決問題**：先前 Podcast 節目無標準逐字稿標籤，Apple Podcasts、Pocket Casts 等播放器無法自動載入逐字稿，且 YouTube Studio 需手動轉換字幕格式。
  - **合規 RSS Feed 注入**：
    - 在 `app/rss.xml/route.ts` 中加入 `<podcast:transcript url="..." type="text/vtt" language="zh-TW" />` 標籤。
    - 在 `app/rss-en.xml/route.ts` 中加入 `<podcast:transcript url="..." type="text/vtt" language="en-US" />` 標籤。
    - 確保 Apple Podcasts、Podcast Index 等相容客戶端可在單集發布時自動取得 WebVTT 格式逐字稿並啟用原生即時字幕顯示。
  - **原生 WebVTT 與 SubRip SRT 字幕端點 (Direct Transcript Endpoints)**：
    - 新增 `/post/{date}/transcript.vtt` 與 `/post/{date}/transcript.srt`（中文主軌）。
    - 新增 `/post/{date}/{variant}/transcript.vtt` 與 `/post/{date}/{variant}/transcript.srt`（多語言或變體支援）。
    - 支援瀏覽器與播放器快取（1 小時 Edge 快取與 24 小時 SWR，支援 CORS 跨域讀取）。
    - SRT 格式可直接下載並拖曳至 YouTube Studio 自動生成 YouTube 影片字幕。

- **網頁端互動同步逐字稿元件 (Web Synchronized Subtitles Player)**：
  - **動態對話時間軸計算**：
    - 新增 `lib/transcript.ts`，支援結構化對話陣列或 Markdown/純文字對話解析（自動識別男女主持人或特定發言者）。
    - 依據實際音訊時長與文字字數加權，加上說話切換間隙（Turn pause），精準產生單調遞增時間軸。
  - **即時音訊播放跟隨與高亮 (Interactive Sync Experience)**：
    - 在文章 Podcast 分頁導入 `components/sync-transcript.tsx` 元件。
    - 即時訂閱播放器時間，當前發言句子自動高亮（柔和外框光暈與「正在播放」動態標籤）。
    - 自動平滑滾動（Auto-scroll），並提供「同步跟隨中 / 手動捲動」切換開關。
    - 點擊任一段落或時間戳即可立即 `seek` 跳轉播放，提供極致流暢的點讀聆聽體驗。
  - **便捷外銷與分享工具列**：
    - 提供「一鍵複製全文逐字稿」、「下載 SRT」、「下載 VTT」快速按鈕。

- **品質驗證與代碼防護 (Quality Gates & Safe Execution)**：
  - 新增 `tests/transcript.test.ts` 涵蓋時間軸單調性、時間格式轉換、VTT/SRT 格式解析驗證。
  - 修復 ReDoS 正則回溯風險、ESLint 導入順序與 TypeScript 嚴格型別檢查。
  - 全套品質檢測（`pnpm check`）62 項測試全數通過，`pnpm build` 建置通過，零 API 金鑰洩漏。

- **Codex 與 Opencode 獨立代碼審查強固 (Codex & Opencode Review Hardening)**：
  - **英文變體講者標籤正規化 (Opencode P1 Fix)**：修復 `lib/utils.ts` 中 `article.dialogue` 未對應英文變體將「女 / 男」轉換為「Cordelia / David」的缺陷，確保英文版網頁逐字稿與下載之 SRT/VTT 標籤一致。
  - **逐字稿互動無障礙增強 (Opencode P2 Fix)**：為逐字稿對話段落補齊 `role="button"`、`tabIndex={0}`、`aria-current`、`aria-label` 與 Enter / 空白鍵鍵盤跳轉監聽；為自動滾動開關補齊 `aria-pressed` 狀態。
  - **資源釋放與計時器防護 (Opencode P2 Fix)**：在 `components/sync-transcript.tsx` 中加入 `copyTimeoutRef` 並在組件卸載（unmount）時清理計時器，避免內存洩漏。
  - **字幕路由 CORS OPTIONS 與 MIME 規範化 (Opencode Review Fix)**：為全部 4 個逐字稿端點補齊 `OPTIONS` 預檢路由與 `Access-Control-Allow-Methods` 標頭，並將 SRT 回應型態對齊為標準 `application/x-subrip`。
  - **RSS Feed 快取即時更新防護 (Codex Review Fix)**：針對 KV 快取可能滯後 7 天之問題，完成線上強制刷新（`?force=true`）將全新 `<podcast:transcript>` 標籤即時寫入 KV 邊緣持久化節點。

## [2026-10-17] 支援標準路由直達與深度分頁分享 (Canonical Routes & Deep Tab Linking)

- **文章分頁標準路由直達 (Canonical Routes for Post Tabs)**：
  - **解決問題**：先前在文章內切換「重點總結」、「Podcast」或「延伸參考」分頁時，瀏覽器網址列固定不變，無法直接複製網址分享特定分頁給他人。
  - **標準路由體系**：
    - 中文主軌：
      - 重點總結：`/post/{date}` 或 `/post/{date}/summary`
      - Podcast 內文：`/post/{date}/podcast`
      - 延伸參考：`/post/{date}/references`
    - 英文版：
      - 重點總結：`/post/{date}/en` 或 `/post/{date}/en/summary`
      - Podcast 內文：`/post/{date}/en/podcast`
      - 延伸參考：`/post/{date}/en/references`
  - **路由層級實作**：
    - 在 `app/post/[date]/[variant]/page.tsx` 中自動辨識分頁參數（`summary`、`podcast`、`references`），支援直接將分頁作為路徑片段直達，並產生對應的 OpenGraph 與頁面 Metadata。
    - 新增 `app/post/[date]/[variant]/[tab]/page.tsx` 完整支援多語言巢狀分頁直達（如 `/post/2026-10-17/en/podcast`）。
    - 新增 `app/agent-markdown/post/[date]/[variant]/[tab]/route.ts` 與在既有 route 支援分頁正規化，確保 AI Agent 請求 `Accept: text/markdown` 時能取得乾淨內容不報 404。
- **客戶端流暢切換與無縫分享 (Client-Side State Sync & Deep Sharing)**：
  - **即時網址連動**：切換分頁時透過 `window.history.pushState` 即時更新瀏覽器網址列，保留背景音訊播放不中斷、無頁面重新整理負擔。
  - **上一頁/下一頁歷程同步**：監聽 `popstate` 事件，當用戶返回上一頁或回到文章根目錄時自動同步當前分頁（經 Codex 審查回饋修正，返回基礎網址時正確預設回 summary 分頁）。
  - **深度連結分享**：「分享此時刻」按鈕會將當前選擇的分頁與播放時間戳整合（如 `/post/2026-10-17/podcast#t=120`），收件人開啟即可直達指定分頁並精準定位音訊播放時刻。
  - **多語言切換按鈕適配 (LangToggle)**：經 Opencode 審查回饋，修復 `components/lang-toggle.tsx` 在分頁網址下切換中英文時的路徑對齊，切換時精準保留當前分頁（如 `/post/2026-10-17/podcast` ↔ `/post/2026-10-17/en/podcast`）。
- **代碼審查與測試驗證 (Codex & Opencode Review Hardening)**：
  - 通過 `codex review --uncommitted` 與 `opencode run` 雙重獨立 AI 代碼審查，修正 popstate 歷程回退預設值、if 區塊 ESLint 規範與語法排版。
  - 全套測試（`pnpm check`）57 項測試全數綠燈通過，`pnpm build` 建置通過。

## [2026-10-12] 修復 Hacker News 主軌遺失問題：自建 2md 三大節點 Markdown 專用解析、Algolia 備援 Fallback、日期偏移修正與客座來源嚴格硬上限 (Fix Missing HN Mainline: 2md Markdown Primary Pipeline, Algolia Fallback, fetchDate UTC Alignment & Hard Secondary Caps)

- **Hacker News 抓取管線全面重構與自建 2md 專用解析（2md Primary Markdown Pipeline & Algolia Fallback）**：
  - **排查原因**：官方 RSS（`news.ycombinator.com/rss`）在 Cloudflare Workers 邊緣節點上常遭 HTTP 419 ("Sorry") 反爬蟲攔截；而舊版爬蟲 fallback 傳入 `format: 'html'`，導致節點回傳包含 "Sorry" 的 157 bytes 錯誤頁面，且舊代碼只用 Cheerio 尋找 HTML class，缺乏專屬的 Markdown 解析器，造成 HN 候選解析為 0 篇。
  - **自建 2md 三大節點全面擔當第一主軌（Primary Pipeline）**：
    - 在 `workflow/hackernews.ts` 新增專用 `parseHackerNewsMarkdown` 解析器，針對 `2md.aiurl.tw`、`2md.glsoft.ai` 與 `create360.ai` 回傳的乾淨 Markdown 進行精準提取（支援標題內括號如 `[pdf]`、提取點數 points、評論數、ID 與補全相對連結），單次即可穩定產出 30 篇完整黑客新聞每日歸檔。
    - 在 `workflow/utils.ts` 中以 `Accept: text/plain` 規格對齊 2md 節點群，並與官方 RSS、`hnrss.org` 並發請求合併。
  - **保留 Algolia Search API 作為後備兜底（Fallback Track）**：
    - 當自建 2md 節點群與 RSS 篇數不足時，自動觸發免費公共端點 Algolia Search API（`buildHnAlgoliaDateUrl` 與 `HN_ALGOLIA_FRONT_PAGE_URL`）作為安全兜底，確保黑客新聞主線永不中斷。

- **日期傳遞修正與主線保底斷路器（Date Parameter Fix & Mainline Safety Breaker）**：
  - **修正抓取日期偏移**：先前在排程執行時 `worker/index.ts` 傳遞 `today = operationDate`（台灣時間 2026-10-12），造成 `workflow/index.ts` 誤將 `fetchDate` 設定為今日（2026-10-12），但在 UTC 00:30 排程執行時今日 HN 首頁幾無足量文章。現已修正為若為今日或未指定時自動抓取 UTC 昨天的完整歸檔日。
  - **主線熔斷守衛（Mainline Failure Circuit Breaker）**：
    - 在 Workflow 抓取步驟（`get all stories`）中加入防呆斷路機制：若變體為 `hacker-news` 但 HN 候選為 0 篇時，直接拋出 `[Mainline Failure]` 異常觸發 Workflow Step 自動重試與告警，徹底杜絕生成無主線文章的殘損節目。

- **雙軌決策後備階段客座嚴格硬上限（Strict Secondary Hard Cap Enforcement）**：
  - **修復後備補齊溢出 Bug**：先前的 `selectStoriesPlanB` 在主線篇數不足時，Stage 2 後備邏輯會盲目補齊所有候選直至達到 `minKeepCount`，導致副來源（GitHub、Dev.to、Reddit 等）突破 4 篇上限。
  - **強制雙重配額限制**：
    - 在 Stage 1 後備選題中嚴格加入 `if (isSecondary && totalSecondary >= maxSecondary) continue;`。
    - 在 Stage 2 後備補齊中，將候補池嚴格限制為僅能從 `remainingHn` 補齊，保證副來源在任何極端情境下絕不突破 `maxSecondaryStories`（最多 4 篇）與各來源單獨上限。

- **Codex 與 Opencode 獨立代碼審查與邊界條件強固（Codex & Opencode Review Hardening）**：
  - **網址成對括號與 Markdown 屬性深度解析（Codex P2 Fix）**：
    - 修復 Wikipedia 等內部帶有右括號的網址（如 `Lisp_(programming_language)`）遭提前截斷的缺陷，改採括號計數深度平衡解析器。
    - 支援序號後空白處理（如 `1. [](vote_url)`），確保投票連結與文章標題完整解析。
    - 支援過濾 Markdown 標題屬性（`[Text](url "title")`）與 protocol-relative URL（`//` 前綴）。
  - **決策模型輸入防禦性正規化（Opencode P2 Fix）**：
    - `maxSecondaryStories` 強制實施 `Math.max(0, Math.floor(...))` 正規化，對未明確定義配額之來源賦予預設上限防護，杜絕逃脫配額邊界的風險。
  - **日誌與熔斷診斷資訊增強**：
    - 主線熔斷錯誤日誌同步標註 `fetchDate` 與 `displayDate`，方便問題排查。

- **測試覆蓋與驗證**：
  - 在 `tests/hackernews.test.ts` 中新增 Algolia API 網址產生與 JSON 解析測試、2md Markdown 解析測試，以及 Wikipedia 括號網址、序號空格等完整回歸測試。
  - 在 `tests/decision.test.ts` 中新增「HN 候選數極少時副來源硬上限驗證（Zero / Low HN Guard）」測試，確保副來源絕不溢出。
  - 全套測試（`pnpm check`）98 項測試全數綠燈通過，且 `pnpm build` 建置通過。

---

## [2026-10-09] 決策評估體系升級「方案 B」：Hacker News 10 篇 + 充實客座 3~4 篇、總篇數擴增至 13~14 篇、節目時長升至 18~24 分鐘 (Plan B Curation Upgrade: 10 HN Stories, Up to 4 Curated Guests, 13~14 Total Budget)

- **方案 B 核心規格落地（Plan B Full-Featured Implementation）**：
  - **篇數預算全面升級（11～14 篇，預設 13 篇）**：
    - 在保有 10 篇 Hacker News 核心骨幹的前提下，適度放寬節目總時長與客座配額，提供更加充沛多元的每日科技廣度。
    - `DEFAULT_PLAN_B_MIN_STORY_BUDGET = 11`、`DEFAULT_PLAN_B_MAX_STORY_BUDGET = 14`、`DEFAULT_PLAN_B_STORY_BUDGET = 13`。
  - **Hacker News 核心主軌維持 10 篇（HN Target 10 Stories）**：
    - `hnFloor = 8`、`hnTarget = 10`、`hnLimit = 10`，確保 Hacker News 在大容量下依舊佔有絕對主導地位（70%～77%）。
  - **客座副來源配額充實（Up to 4 Secondary Guest Stories）**：
    - 客座副來源合計上限由 2 篇放寬至最多 4 篇（`maxSecondaryStories = 4`）。
    - 來源上限配置：Reddit 上限放寬至 2 篇（涵蓋 `r/netsec`、`r/dataengineering`、`r/LocalLLaMA` 等優質板塊），GitHub Trending 1 篇，Product Hunt 1 篇，Dev.to 1 篇。
  - **對話字數與節目時長自動適配（Expanded Dialogue & Duration Budget）**：
    - 對話字數區間由 4,800～6,500 字動態擴展至 4,800～7,800 字（`targetMinChars: 6500, targetMaxChars: 7800`），預期節目長度調整為 18～24 分鐘。
    - 英文版提示詞同步調整目標字數至 2,000～2,800 words。
  - **自動化測試與安全審查驗證**：
    - 更新 `tests/workflow-efficiency.test.ts` 與 `tests/decision.test.ts`，新增方案 B 預設配額與 14 篇全規模挑選測試，93 項測試通過。

## [2026-10-09] 決策評估體系升級「方案 A」：Hacker News 擴至 10 篇 (保底 8 篇 / 目標 10 篇)、客座副來源精選 2 篇、總篇數 12 篇 (Plan A Curation Upgrade: 10 HN Stories, 2 Curated Guests, 12 Total Budget)

- **方案 A 核心規格落地（Plan A Implementation）**：
  - **Hacker News 擴充至 10 篇（佔比達 83.3%）**：
    - 將 HN 硬性保底由 6 篇提高至 `hnFloor = 8` 篇、入選目標由 7 篇提升至 `hnTarget = 10` 篇、來源上限由 8 篇提升至 `hnLimit = 10` 篇。
    - HN 候選抓取數量擴充至 35 篇（由官方 RSS 與 hnrss.org points>=100 競速去重抓取，不增加任何額外 HTTP 請求次數）。
  - **副來源嚴格收緊至最多 2 篇（Strict Secondary Guest Cap）**：
    - 其餘客座副來源（Reddit、Dev.to、GitHub Trending、Product Hunt）合計上限收緊為最多 2 篇（`maxSecondaryStories = 2`），且單一來源嚴格限制最多 1 篇（Reddit: 1, GitHub: 1, Product Hunt: 1, Dev.to: 1），僅作為各社群最高分之點綴亮點。
  - **固定 12 篇黃金總量（Optimal 12-Story Budget）**：
    - 總預算設定為 10～12 篇（預設 12 篇），確保 10 篇純粹高品質黑客新聞搭檔 2 篇跨社群精選，節目總長約 18～21 分鐘。
  - **Worker 限制全維度安全驗證**：
    - 經平台限制與實測推算，10 篇 HN + 2 篇客座僅需約 32 步 Workflow Steps（遠低於 1,024 步上限，佔比 < 3.5%）；單一 step 外部 fetch 最多 7 次（遠低於 50 次限額）；TTS 分段與組裝持續受 5 句/批次與 5 MiB R2 Multipart 串流保護，零記憶體溢位風險。
  - **測試套件擴充**：
    - 新增 `tests/decision.test.ts` 與 `tests/workflow-efficiency.test.ts` 針對方案 A 預設計算、配額縮放與雙軌挑選的自動化單元測試，93 項測試全數通過。

- **決策評估體系校準、雙軌選題機制 (Two-Tier Selection) 與官方 RSS 雙軌備援**：
  - **雙軌選題架構（Two-Tier Selection Mechanism）**：設立主來源 HN 專用主軌與客座副來源配額軌，以演算法徹底杜絕客座來源喧賓奪主。
  - **Hacker News 官方 RSS 雙軌競爭與高可靠 Fallback**：同步請求官方 RSS 與高分 RSS，解決連線逾時問題，注入標準瀏覽器標頭防止 HTTP 419 阻擋。
  - **Clef System One 決策評分 Prompt 校準**：以頂級每日黑客與技術新聞播報為基準，獎勵深度架構與系統突破，嚴格過濾宣傳文與訃聞。
  - **來源品質與多語系嚴格過濾**：引入 Unicode Script 與停用詞過濾 Dev.to 非英語系垃圾文，修復 GitHub Trending 星數抓取問題。
- **Hacker News 官方 RSS 雙軌競爭與高可靠 Fallback（Official HN RSS Ingestion & Fallback）**：
  - 徹底解決 `hnrss.org` 偶發網路逾時或連線中斷（`UND_ERR_CONNECT_TIMEOUT`）問題。
  - 同步請求官方 RSS（`https://news.ycombinator.com/rss`）與高分 RSS（`hnrss.org` points>=100），透過 `Promise.all` 競速抓取並全域去重合併，候選數量擴充至 30 篇。
  - 為官方 RSS 請求注入標準瀏覽器標頭（`DEFAULT_HN_BROWSER_HEADERS`），避免 Cloudflare / HN 返回 HTTP 419 (Page Expired) 反爬蟲阻擋。
- **Clef System One 決策評分 Prompt 校準（Targeted Podcast Curation Prompt）**：
  - 重新校準評分 Prompt，以「頂級每日黑客與技術新聞播報（如同 Hacker News Daily）」為基準。
  - **高分偏好（0.80～1.00）**：前沿 AI/LLM 架構突破、開發者核心工具、資料庫系統、深層系統架構、重大開源釋出、資安漏洞分析及駭客工程文化。
  - **低分過濾（0.00～0.30）**：入門新手教學、行銷 PR 宣傳、求職招募、訃聞悼念、未成熟之展示文。
- **來源品質與多語系嚴格過濾（Language & Star Quality Guardrails）**：
  - **Dev.to 語系防護網**：引入 `isSupportedArticleLanguage`，以 Unicode Script 正則嚴格過濾非拉丁與非中文語系（如泰文、斯拉夫文/俄文、阿拉伯文、印地文、韓文等），並以正則過濾葡萄牙文、土耳其文、西班牙文、法文、德文常見停用詞，確保內容為繁中播報適配之技術好文。
  - **GitHub Trending 星數解析修復**：修正 GitHub Trending 星數抓取邏輯（改由 `a[href$="/stargazers"]` 擷取，修復舊版抓取為 `0 ⭐` 的問題），並取消隨機排序，依真實 Star 排名保留最熱門專案。
- **門禁測試與 Codex 審查驗證**：
  - 新增 `tests/decision.test.ts` 雙軌選題與保底機制單元測試，更新 `tests/workflow-efficiency.test.ts` 預期指標，全套 92 項測試與 Build Gate 通過。

---

## [2026-10-08] Cloudflare CDN 音訊實體路徑 Cache-Busting、2x 倍速播放中止修復與訃聞嚴格過濾 (CDN Audio Path Cache-Busting, 2x Playback Speed Fix & Obituary Guardrails)

- **Cloudflare CDN 音訊實體路徑 Cache-Busting（Audio Path Cache-Busting on Force Rerun）**：
  - **排查發現**：Cloudflare 自訂網域 R2（`r2.david888.com`）在處理音訊串流分段讀取（Byte-Range Requests）時，快取鍵規則會忽略網址後方 Query String（`?t=...`）；且 R2 音訊物件預設為 `max-age=31536000, immutable`（快取 1 年）。當同一天重新生成節目並覆寫 R2 同名物件時，Cloudflare 全球邊緣節點（特別是台灣 TPE POP）依然會回傳舊版音檔，即使使用者開啟無痕視窗也無法繞過邊緣節點的 `HIT` 快取。
  - **架構升級**：在 `lib/utils.ts`、`workflow/types.ts` 與 `workflow/audio.ts` 中支援由 KV 腳本動態指定 `audio` 實體版本路徑。
  - **版本隔離機制**：當觸發重跑（`params.force`）時，系統會自動賦予帶有時間戳或版本後綴的全新 R2 Key（例如 `-v2.mp3` 或帶生成時間戳），上傳完成時回寫 KV 腳本並清除 RSS 快取。
  - **徹底杜絕快取殘留**：重跑生成的音訊擁有 100% 全新唯一的實體網址路徑，徹底破除 CDN 同名鎖死 1 年的隱患，無論瀏覽器、CDN 節點或 Podcast 訂閱客戶端皆保證即時讀取最新單集。
- **2x 倍速播放中斷崩潰修復（2x Playback Speed Abort Bug Fix）**：
  - **問題根因**：`AudioPlayerProvider` 的 mount `useEffect` 依賴了 `[playbackRate]`，當使用者點選 2x（或任意倍速）時，會造成整個 mount effect 重新執行並對 `audioRef.current.src` 重新賦值。HTML5 `<audio>` 在播放中若被重新賦值 `src`，會立即中斷當前解碼並拋出 `AbortError`，造成播放器介面卡死，必須重新載入整頁才能恢復。
  - **修復實現**：改用 `useRef` 保存即時播放速度，設定倍速時直接對底層音訊元素套用 `audio.playbackRate = rate`，徹底消除重複賦值 `src` 的行為；切換倍速時播放持續流暢無卡頓，且記憶速度設定至 `localStorage`。
  - **單集即時同步（Episode Auto-Sync）**：文章卡片 `isCurrentEpisode` 改為嚴格校驗當前 `audioSrc`；當後端重新生成單集時，前端會自動辨識並同步更新底端播放器，防止使用者點擊「繼續播放」時載入舊網址。
- **訃聞與悼念性質主題嚴格過濾機制（Strict Obituary & Memorial Filter）**：
  - 在 `workflow/decision.ts` 與 `workflow/prompt.ts` 建立雙重審查防護網，針對各社群中純粹個人逝世、生平紀念或悼念文章（如 Margaret Hamilton 辭世）進行嚴格過濾，確保每日早晨節目聚焦於活躍之技術進展、架構創新與開源動態。

---

## [2026-10-08] Clef/Jev 多層次決策模型接入、全資訊源每日候選 (Plan B) 與品質浮動制 (Multi-Tier Decision Engine, All-Source Plan B & Dynamic Quality Budget)

- **多層次 System One 決策模型架構（Multi-Tier Decision Engine）**：
  - 接入 `workflow/decision.ts`，支援三層式階梯容錯架構：
    - 第一層（主力）：`https://clef.create360.ai/v1/systemone`（`clef-flash` 模型，支援 50 秒逾時保護）。
    - 第二層（自建備援）：`https://clef.aiurl.tw/v1/systemone`（CPU 自架節點，50 秒逾時保護）。
    - 第三層（雲端備援）：`https://api.typesafe.ai/v1/systemone`（`jev-latest` 模型，支援 Bearer Auth 金鑰認證）。
  - 全域執行期限動態倒數（Global Deadline Clamping）：90 秒跨批次動態預算管理，若剩餘時間低於 2 秒自動停止嘗試下一層，嚴格杜絕 Cloudflare Workflow Step 逾時風險。
  - 將新聞抓取（`get all stories`）與模型評分（`curate stories with decision model`）拆分為獨立 Workflow Step，避免失敗時重複執行耗時的網路抓取。
- **全資訊源每日候選池與來源多樣性上限（Plan B All-Source Curation）**：
  - 徹底解除過去僵化的星期輪替排程限制，每天平行自 5 大社群抓取 32 篇候選（Hacker News 10 篇、Reddit 6 篇、GitHub 5 篇、Product Hunt 5 篇、Dev.to 6 篇），僅耗用 5 次外部請求（遠低於 50 次限額）。
  - 引入來源配額上限（Curation Caps）：Hacker News 最多 4 篇、其餘來源最多 2～3 篇，保證多樣性並防範單一社群霸榜。
  - 商業宣傳廢文與入門教學自動過濾：依據文章適題度機率（`decisionScore >= 0.50`）嚴格去蕪存菁。
- **品質浮動制（Dynamic Quality-Driven Story Budget: 6～9 篇）**：
  - 捨棄過去死板固定篇數（舊版 12～13 篇），改採品質驅動之動態區間（預設保底 6 篇、最高 9 篇）：
    - 大新聞日：高分技術文章充足時，選取最多 9 篇，資訊量充沛。
    - 技術清淡日：僅達標少數篇數時，自動由次高分候補補齊至 6 篇保底，確保節目長度（約 9 分鐘）且絕不濫充廣告文。
    - 平日一般情況：有幾篇高分就選幾篇（7～8 篇），單篇探討更深入、David 與 Cordelia 對話更具技術深度。
  - 大幅減輕系統開銷：較舊版減少 30%～50% 之 TTS 語音生成與內文抓取負擔，記憶體與 Step 配額更加健康穩固。
  - 支援透過環境變數 `MIN_STORY_BUDGET` 與 `MAX_STORY_BUDGET` 自訂區間；若設置 `CLEF_ENABLED="false"` 則自動回退 Plan A。
- **門禁測試與 Codex 審查驗證**：
  - 新增 `tests/decision.test.ts` 與 `tests/workflow-efficiency.test.ts` 單元測試（包含動態浮動篇數、多層次容錯、來源上限、批次分流），88 項測試全數綠燈通過。
  - 通過 `codex review` 獨立代碼審查，確認無任何回退瑕疵。

---

## [2026-10-05] 全站底部懸浮播放列、英聽練習多段速 (0.5x~0.9x) 與 Codex 審查重繪隔離 (Global Bottom Dock Player, Listening Practice Speeds & Codex Verification)

- **全站底部浮動播放列（Global Bottom Dock Player）**：
  - 導入全域懸浮播放列（`components/global-bottom-player.tsx`），採毛玻璃質感與行動端安全邊界設計（`backdrop-blur-xl bg-white/95 border-t shadow-2xl`），頁面滾動時播放狀態持續不中斷。
  - 大幅瘦身文章卡片頂部黏性標頭（Sticky Header），移除原本肥大之卡片內 Web Component 播放器，釋放近 100px 手機垂直可視高度，提供乾淨無干擾之逐字稿與摘要閱讀體驗。
  - 底部控制列具備：單集標題導引、無遮擋 10 秒倒轉/快轉圖示（44×44px 觸控無障礙規範）、流暢進度滑動條（Scrubber）、時間戳記直接複製分享鍵以及最小化關閉鍵。
  - 更換左側原有的「HN」純文字方塊為真實節目封面縮圖（依語言切換中文橘底或英文藍底封面），並保留播放中呼吸綠燈提示。
  - 修復 10 秒倒轉與快轉圖示圓弧切穿「10」數字之視覺遮蔽瑕疵，改以專屬向量繪製無遮擋圓弧與清晰置中數字。
  - 播放列整合「分享此時刻」按鈕：點擊直接將當前秒數之播放網址（`#t=...`）複製至系統剪貼簿，免除叫起系統分享選單之繁瑣步驟，並以動態勾選圖示與提示氣泡提供即時視覺回饋。
- **英聽訓練專屬慢速檔位（0.5x / 0.75x / 0.9x）與常用倍速**：
  - 針對英語聽力練習需求，特別擴充支援 `0.5x`（慢速練習）、`0.75x`（英聽首選）、`0.9x`（微慢適應）三檔慢速，連同 `1.0x`、`1.25x`、`1.5x`、`2.0x` 共七段精準速度調控。
  - 速度設定自動同步至本機儲存（`localStorage`），跨集數與重整頁面皆能自動記憶學員喜好的練習速度。
  - 慢速檔位具備耳機圖示與專屬標記，介面層次分明且單手觸控易於切換。
- **英文版專屬識別封面（English Edition Podcast Cover Art）**：
  - 為解決訂閱中英文雙版本時 Apple Podcasts 與 Podcast Apps 封面同為橘底「每日放送」而難以分辨的問題，特別設計並建立 3000×3000 高解析度英文專屬封面（`public/podcast-cover-en.png`）。
  - 採用專案代表性色票經典科技藍（Pantone Classic Blue `#0F4C81`）作為基底，搭配「David888 Daily Tech」與「ENGLISH EDITION」膠囊標章，與中文版經典橘（`#FD670C`）形成高度和諧且一目了然之視覺區隔。
  - 同步更新 `app/rss-en.xml` 節目封面連結、`/en` 頁面之 OpenGraph/Twitter 社群分享預覽圖以及鎖定畫面之 MediaSession 封面圖。
- **Codex 審查驗證與時間更新重繪效能隔離（Fast-Updating State Isolation）**：
  - 呼叫 `codex review --uncommitted` 進行代碼複審，針對「關閉播放列時停止播放與文章卡片重新喚起」、「已選中單集開啟時間戳連結直接定位」完成修正。
  - 依 Codex 審查建議，將 `currentTime` / `duration` 等高頻更新狀態拆分至獨立的 `AudioTimeContext`，首頁全部文章卡片與 Markdown 渲染全面解耦；音訊播放中時間更新僅驅動計時器與進度條，根除整頁反覆重繪與 Markdown 重新解析之效能消耗。
- **門禁與全量測試驗證**：
  - 擴充 `tests/playback-share.test.ts` 單元測試（包含英聽慢速清單、10 秒無遮擋圖示、剪貼簿直接複製、英文專屬封面存在與引用校驗），全數通過 `pnpm check`（88 項測試全數綠燈）。
  - Next.js 15 與 OpenNext Cloudflare Worker 打包編譯測試通過（`pnpm build` 與 `pnpm opennext` 均為 exit code 0）。

---

## [2026-10-02] Hacker News 高分篩選、三層階梯式容錯與 Codex 審查驗證 (Hacker News High-Points RSS & Tiered Fallback Architecture)

- **整合 `hnrss.org` 高分篩選機制（High-Points RSS Feed）**：
  - 將 Hacker News 主要抓取來源升級為 `https://hnrss.org/frontpage?points=100`，篩選點數達 100 分以上的優質焦點報導，過濾剛登上次頁但快速沉沒的低熱度內容。
  - 支援透過環境變數 `HN_MIN_POINTS`（預設 `100`）自訂分數門檻；若設為 `0` 則抓取全首頁。
  - 新增 `parseHnMinPoints` 嚴格校驗門檻輸入，若遇無效數值或格式異常安全回退預設門檻，防止篩選靜默失效。
- **純函式解析與防重複選取模組（`workflow/hackernews.ts`）**：
  - 建立專屬純解析模組，同時相容 `hnrss.org`（提取 `Points` 與留言數）與官方 `news.ycombinator.com/rss` 格式。
  - 實作 `selectHackerNewsStories` 結合現有的 7 天 ID 與標準化 URL 去重機制，杜絕跨日重複入選相同新聞。
- **三層階梯式容錯架構（Tiered Fallback Architecture）**：
  - **第一層（高分精選）**：優先由 `hnrss.org` 抓取具備高討論度之熱門文章。
  - **第二層（官方補足）**：若高分文章經 7 天去重後未達目標篇數（平日 7 篇、週日 10 篇），自動請求官方 RSS 補足缺額，兼顧新聞深度與每日集數配額穩定性。
  - **第三層（網頁爬蟲備援）**：若 RSS 服務皆異常（0 篇），自動 fallback 至原有的自建 Reader Proxy 爬取歷史 Front 頁面。
  - 針對各 RSS 外部連線加入 `AbortController` 10 秒防護，並將逾時保護完整涵蓋至內文串流讀取（`response.text()`），避免 Worker 掛起。
- **Codex Code Review 與門禁驗證**：
  - 呼叫 `codex review --uncommitted` 進行非交談式代碼複審，針對連線逾時覆蓋範圍與門檻解析邊界完成強化，複審結果為零瑕疵（Zero actionable defects）。
  - 新增 `tests/hackernews.test.ts` 單元測試，`pnpm check`（78 項測試）與 `pnpm build` 全數綠燈通過。
  - Generation Worker (`daily-podcast-worker`) 已完成編譯並部署上線（版本 `c1873070-9df7-4c75-bf86-53b3f8ca73ba`）。

---

## [2026-09-30] 全英文 Podcast、流水線級聯共享快取與英文斷句音訊修復 (English Podcast, Cascading Pipeline & Sentence Splitting Fix)

- **全英文 Podcast 雙語架構與多語系前端 (Bilingual UI & English Podcast Variant)**：
  - 前端網站加入「🌐 EN / 繁中」語系切換功能與 i18n 字典支援，提供獨立英文單集與首頁路由（`/en` 與 `/post/[date]/en`）。
  - 建立專屬獨立英文 RSS Feed（`/rss-en.xml`），完美對接 Spotify、Apple Podcasts 與 YouTube Podcasts 英文頻道。
  - 在 `lib/utils.ts` 中優化發言者標籤映射：針對 `variant === 'en'` 自動將對話發言者正規化為 **`Cordelia:`** 與 **`David:`**，中文節目維持繁體標籤「女: / 男:」。
- **英文斷句演算法修復與單字完整性保護 (Sentence Splitting & Word Boundary Protection)**：
  - 重構 `workflow/efficiency.ts` 中的 `splitDialogueText`：
    - 正則式新增英文句號與小數點識別支援 `(?<=[.!?])\s+(?=[a-z0-9"'])`，保護小數點與版本號（如 `1.73%`、`3.8`）不被切碎。
    - 超長句子 fallback 切分引入單字空格邊界保護（`lastIndexOf(' ', maxChars)`），嚴格禁止從單字內部硬切，徹底根治 `rendered` 被切成 `rende` / `red` 以及標點分離、同講者連續兩次標籤的異常。
  - 全新生成並替換 2026-09-30 英文版 45.5 MB 完整語音檔，消除 TTS 合成因文字切裂產生的斷音與停頓。
- **流水線級聯（Cascading Pipeline）與雙語選題/2md 內文快取共享 (Cascading Workflow & Shared 2md Cache)**：
  - **因應 Cloudflare Free Plan 5 個 Cron 上限**：維持單一 Cron `30 0 * * *`（台北時間 08:30），由繁中版完成後於步驟 `trigger english script workflow` 自動級聯發起英文版工作流，零多餘 Cron 消耗。
  - **0 重複 2md 爬蟲外發請求**：
    - 英文版執行時，自動優先復用中文版當日已精選之 10 大熱門新聞，確保中英雙語焦點 100% 同步。
    - 在文章內文解析階段，英文版直接讀取中文版已經轉好的英文 Markdown（2md）快取，跳過外部網頁抓取，徹底守護 Cloudflare 免費方案每次執行 50 次子請求的預算上限。
    - 若中文版尚未生成，英文版自動安全降級為獨立抓取，維持單獨執行能力。
- **根治 OpenNext Dev Proxy 預渲染死鎖 (OpenNext Prerender SQLite Locking Fix)**：
  - 修正 `next.config.mjs`：無條件呼叫 `initOpenNextCloudflareForDev()`，徹底排除 Next.js 15 在靜態預渲染（19 頁）時各子程序多重啟動 Miniflare 並發寫入本機 DO 狀態造成的 `SQLITE_BUSY` 與 `SQLITE_READONLY` 死鎖問題。
- **社群自動發文排程（Orca Automations）**：
  - 成功註冊本機 Orca 排程（`e0fe7092-5f99-4e45-89ba-3f2b07ad77c5`），固定於每日上午 11:00（Asia/Taipei）自動執行 `pnpm social:dry-run` 預檢，並調用 `node scripts/social-post.mjs` 透過本機 Chrome 工作階段自動發布當日重點整理至 X (Twitter) 與 Meta Threads。
- **完整門禁驗證與部署**：
  - 新增並通過英文斷句測試、小數點保護測試、多語系講者映射測試與 Cron 路由測試（73 項單元測試全數綠燈）。
  - Web Worker (`daily-podcast`) 與 Generation Worker (`daily-podcast-worker`) 均已順利編譯並更新部署上線。

---

## [2026-09-09] 全來源跨日滾動去重、30 天主題歷史庫與主持人前情回顧 (Full-Source Rolling Deduplication & Topic Archive Callbacks)

- **實作全來源 7 天 ID 與 URL 滾動去重**：
  - 解決過去僅 Reddit 去重，導致 Hacker News、GitHub 等來源的熱門主題（如「古巴比倫甜菜燉羊肉食譜」與「1024 位元組 Python 直譯器」）因持續停留在首頁榜單而連播兩天的問題。
  - 在 KV 建立 `dedupe:${env}:${variant}:stories` 索引，於抓取與候選故事切片前自動過濾並順延遞補全新文章。
- **建立輕量 30 天主題歷史庫（Topic Archive Index）**：
  - 在 KV 建立 `topics:archive:${env}:${variant}` 滾動索引，保存過去 30 天每集的完整標題、核心焦點摘要與技術關鍵字。
  - 手動回填 2026-09-03 至 2026-09-09 所有已發布集數至正式環境 KV。
- **支援主持人對話中自然引用歷史集數（防幻覺前情提要）**：
  - 實作關鍵字語意匹配演算法 `findRelevantHistoricalTopics`，當今日故事與過去主題有技術延續性時，自動注入真實歷史集數錨點至 Prompt。
  - 在 `workflow/prompt.ts` 制定嚴格防幻覺指南，授權主持人在對話中自然呼應前情提要（如「還記得我們在 9 月 7 號聊過...」），增強節目連續性與專業深度。
- **補齊完整單元測試與品質檢查**：
  - 在 `tests/workflow-efficiency.test.ts` 新增網址正規化、7 天去重過濾、30 天主題索引維護與語意關鍵字匹配測試，全數通過 `pnpm check`。

---

## [2026-09-04] Gemini TTS 語音合成重試、多 Key 容錯切換與移除 Edge-TTS (Gemini TTS Retry, Multi-Key Failover & Edge-TTS Removal)

- **Gemini TTS 加入 45 秒強制逾時控制（AbortSignal Timeout）**：
  - 在 `workflow/tts.ts` 中，替所有 Gemini API 呼叫（`fetch`）加入 `AbortSignal.timeout(45_000)`。
  - 徹底解決遠端 Google 伺服器若遇長連線掛起或無回應時，工作流在單一步驟死等超過 15 分鐘導致 `WorkflowTimeoutError` 的架構缺陷。
- **實作智慧指數退避重試（Exponential Backoff Retry）**：
  - 遇到 429（瞬時限流）、500/502/503（伺服器錯誤）或網路連線逾時等暫態異常時，自動退避等待（1 秒、2 秒...）於同一把 Key 原地重試最多 2 次，可自行消化 90% 以上的偶發性網路抖動。
- **支援多把 Gemini Key 自動容錯切換（Multi-Key Failover）**：
  - 新增 `createGeminiTtsConfigs` 模組，支援環境變數與 Secret 設定 `GEMINI_TTS_FALLBACK_API_KEY`（或 `GEMINI_TTS_FALLBACK_API_SECRET`），並相容插槽 `GEMINI_TTS_FALLBACK_1_API_KEY` 至 `GEMINI_TTS_FALLBACK_5_API_KEY`。
  - 當第一把 Key 遇到 401/403 權限異常或 429 配額耗盡重試完畢後，系統會自動無縫切換至備用 Key 繼續完成語音合成。
  - 全程維持 100% 原生 Gemini 2.5 Flash 24kHz PCM WAV 高擬真音質，徹底杜絕破音、變聲或格式衝突問題。
- **徹底拔除 Edge-TTS 自動降級**：
  - 移除以往主服務失敗時自動降級至 Edge-TTS 的機制，杜絕 `@echristian/edge-tts` 在 Cloudflare Workers 底層因 WebSocket 握手掛起造成的無限卡死，以及 WAV 剝除 Header 硬接 MP3 導致的音訊損毀問題。
- **補齊完整單元測試與品質檢查**：
  - 新增 `tests/tts-fallback.test.ts`，驗證 Key 解析、暫態錯誤重試、401 立即切換、429 配額切換與絕不降級 Edge-TTS 等情境。
  - 納入 `package.json` 的 `test:workflow-security` 測試套件，並全數通過 `pnpm check`。
- **線上 Worker 部署**：
  - Generation Worker (`daily-podcast-worker`) 已正式部署上線（版本 `7d40017a-fcc3-44be-bd52-45eeeaccf502`）。

---

## [2026-09-03] 消除 KV 讀取放大與 RSS 快取優化 (KV Read Amplification Elimination & RSS Cache)

- **根除 RSS 90 天盲猜之讀取放大問題**：
  - 解決原本在 `/rss.xml` 透過 `getPastDays(90)` 盲猜過去 90 天日期的架構瑕疵。原架構下每當 Apple Podcasts、Spotify、Feedly 等外部平台爬蟲請求一次 RSS，就會產生 90 至 180 次 KV 讀取，導致極低訪客流量下每日 KV 讀取高達 3 萬多次並逼近 10 萬次免費上限。
  - 引入單鍵 KV 快取 `cache:{env}:{variant}:rss.xml`，所有外部請求優先讀取已產生的 XML。單次請求 KV 讀取由原本的 90~180 次驟降至 1 次（邊緣快取命中時為 0 次），讀取消耗削減達 99.4%。
- **建立集數日期索引清單（Episode Date Index）**：
  - 在 `workflow/efficiency.ts` 與 `lib/content.ts` 新增 `index:{env}:{variant}:dates` 規範與管理函式。
  - 首頁分頁（`getHomepageArticles`）與 Sitemap（`app/sitemap.ts`）直接依賴此索引清單進行日期分頁與網址生成，徹底消除原本使用 `KV.list()` 全庫動態輪詢的做法，徹底解除 Cloudflare KV 每天 1,000 次 `list()` 的額度上限風險。
  - 後端 Generation Worker（`workflow/index.ts`）在每日儲存新腳本時，自動將新集數日期去重並排序寫入索引。
- **自動化 RSS 快取更新與失效機制**：
  - 在 `workflow/audio.ts` 完成音訊 Multipart 上傳與 R2 最終確認後，清理步驟會自動刪除舊的 `rssCacheKey`，確保音檔發佈完成後隨後的第一次外部請求會自動生成包含最新音訊連結的 RSS Feed 並重新快取。
  - 在工作流強制重跑（`force clear script cache`）時，亦同步清除 RSS 快取以維持資料一致性。
- **補齊單元測試與門禁驗證**：
  - 在 `tests/workflow-efficiency.test.ts` 新增索引 Key 正規化、RSS Cache Key 建置、日期排序與去重邏輯之單元測試。
  - 通過 `pnpm check`（lint, typecheck, 52 workflow tests, 27 web cache tests, 4 webmcp tests, 4 pwa tests, 6 build-gate tests）與 `pnpm build`。
- **上線部署版本**：
  - Generation Worker (`daily-podcast-worker`)：版本 `9e2b66c0-1881-4da7-a4b3-1e47e4643fb6`。
  - Web Worker (`daily-podcast`)：版本 `9f7cebba-a9ec-4ff3-8568-0a275aeae3da`。

---

## [2026-09-01] 單集頁面頂部固定導航列優化 (Article Card Sticky Header Enhancement)

- **整合標題、播放器與分頁列為統一頂部固定容器**：
  - 重構 `components/article-card.tsx`，將**文章標題（`CardHeader`）**、**音訊播放器（`AudioPlayer` + 分享按鈕）**與**分頁切換列（`TabsList`：總結 / Podcast / 參考）**共同封裝進同一個頂部固定區塊（`sticky top-0 z-30 bg-white/90 backdrop-blur-md`）。
  - 修復以往向下滾動長篇 Podcast 逐字稿或總結時，標題與 Tab 切換按鈕會被捲出可視範圍、只剩下播放器的問題。
  - 滾動瀏覽內容時，使用者可隨時看見當前集數標題、控制播放進度，並直接切換「總結 / Podcast / 參考」分頁，無須再手動滑回頁面頂部。
  - 在固定容器底部增加微細分隔線（`border-b border-zinc-200/30`），確保下方文字內容滾動穿過時視覺乾淨且層次分明。

---

## [2026-08-30] 修復手機版與行動端音訊無法播放問題 (Mobile Audio Playback Fix)

- **移除 `<audio>` 標籤 `crossOrigin="anonymous"` 限制**：
  - 前端 `podcast.david888.com` 與音訊儲存網域 `r2.david888.com` 為跨子網域；原本的 `crossOrigin="anonymous"` 會強制行動端瀏覽器（特別是 iOS Safari / WebKit WebViews）進入嚴格 CORS 檢查模式。因 R2 自訂網域未回傳 CORS 標頭，導致 iOS Safari AVPlayer 直接拋出錯誤並中斷播放。
  - 移除 `crossOrigin` 屬性後，瀏覽器以標準 `no-cors` 媒體串流管道播放，全面相容 iOS Safari、Android Chrome 及各式 In-App Webview。
- **補齊 R2 音訊 Multipart Upload 的 `httpMetadata` MIME 類型**：
  - 在 `workflow/audio.ts` 中的 `createMultipartUpload` 設定正確的 `httpMetadata`（`contentType: isGeminiTTS ? 'audio/wav' : 'audio/mpeg'`, `cacheControl: 'public, max-age=31536000, immutable'`），確保音檔上傳至 R2 後具備標準 `Content-Type` 標頭，防止行動端播放器因判定為未知二進位流（`application/octet-stream`）而拒絕解碼。
- **修正 `/static/[...path]` 串流代理之 RFC 7233 規範與 CORS 支援**：
  - 修正 HTTP 206 Partial Content 回應中的 `Content-Length` 標頭計算，改為該 Range 切片的實際長度（而非整檔總大小 `file.size`），修復 iOS Safari 在探測位元組範圍（`Range: bytes=0-1`）時因長度不符而中止連線的 Bug。
  - 增加依附副檔名（`.mp3`、`.wav`、`.png`、`.jpg`）自動解析 MIME 類型之邏輯。
  - 補齊 CORS 標頭與 `OPTIONS` 預檢回應支援。
- **更新 `public/_headers`**：
  - 在 `/*.mp3` 規則中補齊 `Access-Control-Allow-Origin: *` 與 `Access-Control-Expose-Headers`。
- **重構 Sitemap 為全量歷史永久收錄（0 死連結、無天數上限）**：
  - 徹底移除 Sitemap 的天數限制，直接透過 `HACKER_NEWS_KV.list()` 動態檢索整個資料庫（含現代與歷史集數），**永久收錄有史以來的每一集節目（無 90 天或 365 天限制，永遠不過期）**。
  - 僅收錄資料庫中真實存在的文章頁面，達到 100% 有效連結，徹底杜絕 404 死連結，提升 Google SEO 權重。
- **全面救援還原歷史節目資產（304 集歷史節目全數回歸）**：
  - 掃描 R2 儲存庫中完整保留的歷史 MP3 音訊檔，透過批次匯入將過去因 7 天 TTL 過期而遺失的 **304 集歷史節目全數重建寫入 Cloudflare KV 並永久保存**。
  - 現在 Sitemap 已收錄共 **321 集節目**，涵蓋 2025 年創台至今所有集數，使用者與搜尋引擎皆可永久訪問與播放歷史節目。
- **現代化升級首頁分頁器 UI（支援數字頁碼 pills、快速跳頁與全量導航）**：
  - 重構 `components/pagination.tsx`，引進現代毛玻璃卡片（Glassmorphism）與 Lucide 向量圖示導航。
  - 新增「動態數字頁碼 Pills」與省略號，清晰顯示當前頁面與前後集數。
  - 新增「第一頁 / 上一頁 / 下一頁 / 最後一頁」完整雙箭頭與單箭頭導航按鈕。
  - 新增「快速跳頁輸入框（Jump to Page）」，輸入頁數並按下 Enter 即可瞬間跳轉至任意歷史頁面（1 ~ 54 頁）。
  - 全面相容行動端與桌面端自適應排版（響應式 Touch Targets 與高對比度深淺色模式支援）。
- **取消網站首頁與資料庫過期限制，全面改為永久典藏（僅 RSS 保留 90 天）**：
  - 網站首頁 (`app/page.tsx`、`lib/content.ts`) 改為由 KV 動態檢索全量歷史集數並提供分頁瀏覽（共 54+ 頁，所有歷史集數皆可翻頁瀏覽與永久收聽）。
  - 單集文章頁面 (`/post/[date]`) 永久保留，隨時可訪問與播放。
  - 網站地圖 (`/sitemap.xml`) 永久收錄全量集數（目前已收錄共 321 集）。
  - Podcast RSS Feed (`/rss.xml`) 維持保留最新 90 天（一季約 90 集），確保各大 Podcast 播放器同步最新節目且極速回應。
  - 徹底移除 `workflow/index.ts` 中 `save script to kv` 的 `expirationTtl`（原先設定為 7 天過期，導致歷史節目在 7 天後被 Cloudflare KV 自動清除），改為**永久保存（無過期時間）**，並同步清除線上既有集數的 TTL 限制，實現永久典藏。

---

## [2026-08-23] WebMCP AI Agent 工具支援

- 在全站 layout 加入 WebMCP client provider；支援的 Chrome 會透過 `document.modelContext.registerTool()` 註冊網站工具，不支援的瀏覽器則維持原有功能並自動降級。
- 新增 `list_recent_episodes`，讓 AI Agent 讀取分頁後的近期集數、日期、摘要與音訊連結。
- 新增 `get_episode`，讓 AI Agent 依日期與變體取得既有 Markdown 文章內容；`main` 會正規化為 `hacker-news`。
- 新增 `open_episode`，讓 AI Agent 開啟指定 Podcast 集數頁面供使用者查看與播放。
- 所有工具輸入都會驗證日期、變體與頁碼；外部新聞內容標記為不受信任資料，工具輸出限制為 1,500 字元，避免無界內容進入模型上下文。
- 新增 WebMCP helper 測試，並將 `test:webmcp` 納入 `pnpm check`。
- Web Worker version：`81bff5d6-92a4-4c21-bc8e-4673dd546658`；已部署至 `https://podcast.david888.com` 對應的 Cloudflare Worker。

---

## [2026-08-10] llms.txt 與 llms-full.txt 規範支援

- 依據 llmstxt.org 標準實作 `/llms.txt` 與 `/llms-full.txt` 端點（同時提供 `public/` 靜態檔案與 App Router 動態路由）。
- 提供精簡與完整的網站結構索引、文章路由格式、RSS/Sitemap 鏈結、AI Agent Skills 索引、OpenAPI 規範與維護團隊資訊。
- 在 `lib/discovery.ts` 與 `middleware.ts` 首頁探索標頭中加入 `Link: </llms.txt>; rel="llms-txt"; type="text/markdown"`。
- 在 `skillDocuments` 中新增 `llms-txt` 說明文件，並更新 `robots.txt` 與 `OpenAPI` 規格。

---

## [2026-08-09] 修正 Podcast 腳本 schema 與付費步驟重試次數

- 移除對 LLM 結構化輸出的單段 380 字與總段數硬性 schema 上限，避免模型只因些微超出提示詞目標，就讓整份有效 JSON 觸發 `AI_NoObjectGeneratedError`。
- 生成後由本地純函式依標點切成最長 380 字的對話段；沒有標點的長句也會安全切開，TTS 端共用同一套切段邏輯。
- 接受模型偶爾以 `Cordelia`／`David` 回傳 speaker，儲存前統一轉為既有的「女」／「男」。
- AI 與 TTS Workflow step 的 `retries.limit` 由 2 改為 1，使 Cloudflare 的實際執行從最多三次降為最多兩次總嘗試；AI SDK 內層仍不重試。
- 新增 schema 漂移、標點切段、無標點長句與重試預算的回歸測試。
- Generation Worker version：`02b1b7fd-9821-4c79-8d21-bc48feb1e110`；部署時未手動觸發 AI 或 TTS。
- 週日的 Hacker News 配額由 7 篇提高為 10 篇；其他星期與來源配額不變，且不重跑已完成的 2026-08-09 節目。
- 確認 Reddit 候選清單仍直接呼叫 Reddit JSON API；目前該端點回傳 `403`。`create360.ai` 用於入選後的文章內文備援，但代抓 Reddit 頁面時同樣取得封鎖頁，不能取代正式的 Reddit API 授權。
- 週日配額版 Generation Worker：`3f3ff96f-f26b-4170-bfaf-06d2f37823ff`；部署時未觸發任何 AI 或 TTS Workflow。
- Reddit 候選來源由五個必定回傳 `403` 的 JSON API 請求，改為一個涵蓋 LocalLLaMA、coding、netsec、sysadmin、dataengineering 的合併 Atom RSS；選文依日期輪替 subreddit 順序，同一天重跑仍維持相同結果。
- 入選的 Reddit 故事改讀單篇 Atom RSS，直接取得 self post 正文與最多 20 則留言；連結貼文的外部文章才交給自架 reader。Reddit RSS 請求之間以 40 秒 Workflow 持久化等待遵守匿名 rate limit，不占用 Worker CPU。
- 實際 smoke test：合併 RSS 單次取得 25 篇候選；單篇 RSS 取得 785 字原文與 20 則、共 4,035 字留言。create360 的 URL 陣列與換行批次均確認不受支援。
- Reddit RSS 架構版 Generation Worker：`49428aff-94c7-41dd-9c1b-09391358880a`；部署時未觸發任何 AI 或 TTS Workflow。
- 一般外部文章的 primary reader 改用 create360 `/v1/batch`，每批最多 5 篇；成功內容先寫入獨立 R2 checkpoint，後續故事步驟只讀 checkpoint 再抓留言，避免大文章進入 Workflow step state。
- batch 項目失敗、內容過短或服務異常時，個別故事仍照既有 create360／第二台／第三台 reader fallback；Reddit 保持 RSS 架構，不併入 batch 以避開 `429`。
- create360 batch 架構版 Generation Worker：`7944324f-d162-47e2-9acf-f7707d32ed36`；部署時未觸發任何 AI 或 TTS Workflow。

---

## [2026-08-08] 主持人風格、台灣用語與 TTS 節目預算

### 摘要

調整 Podcast 腳本提示，恢復 Cordelia 技術樂觀派與 David 工程現實派的對立風格，並加強
David 的技術解說責任。同步統一 AI 產出、網站介面、PWA 描述與維護文件的台灣用語，且在
Cloudflare Workers Free plan 的 50 次外部 subrequest 限制內保留 15–20 分鐘的節目內容。

### 對話稿與主持人定位

- Cordelia 從產品願景、使用者價值、架構潛力與正面證據展開觀點；David 從技術原理、部署、
  維護、相容性、授權、效能與 Bug 檢驗主張。
- David 不再只負責質疑。每個故事都必須補充背景或核心原理，重要故事至少安排一段完整的
  機制解說，再進入雙方的價值判斷。
- 保留支持與反對觀點的角色張力，但所有評論、Issues、價格、使用經驗與因果關係都必須能由
  原始素材支持，避免為了製造衝突而補造翻車案例。
- Hacker News、Reddit、GitHub Trending、Product Hunt 與 Dev.to 依來源採用不同分析角度，
  繼續直接閱讀 `<raw-story-content>`，不增加額外 LLM 規劃或審稿呼叫。
- 移除套版式聊天句型與固定訂閱宣傳收尾，維持 DAVID888 Daily 原有的技術調查與觀點交鋒風格。

### 節目長度與 Free plan 保護

- 正常對話目標依故事數計算，10 篇故事為 24 段、13 篇故事為 30 段，硬上限由 40 段降為
  34 段，替 TTS 失敗與 fallback 保留外部 subrequest 餘裕。
- 單段提示詞目標由 2,000 字收斂為 380 字，低於 400 字 TTS segment 上限，減少單一
  `dialogue` 項目被拆成多次 TTS 呼叫；生成結果的硬性驗證已於 2026-08-09 改為本地安全切段。
- 實質討論以 220–360 字為主，全稿參考範圍為 4,800–6,500 字，目標節目長度約 15–20 分鐘。

### 台灣用語

- AI prompt 明確要求台灣繁體中文，將「播客、博客、用戶、搜索引擎、評論區、內存、函數、
  純文本、超鏈接、音頻」等用語改為「Podcast、部落格、使用者、搜尋引擎、留言討論、記憶體、
  函式、純文字、超連結、音訊」等台灣常用說法。
- 網站 Podcast 分頁、節目描述、PWA manifest、README、操作指南、部署腳本與程式註解同步整理。
- 新增 build-gate 測試，防止主要 prompt 與對外文案重新加入已排除的用語或外部模板句型。

### 驗證與部署

- `pnpm check`、`pnpm build` 與 OpenNext Cloudflare build 全數通過。
- ESLint 維持 0 error，保留 6 個既有 warning。
- Generation Worker version：`7201ae2a-14ea-4f23-9b87-60f1d0c90aa5`。
- Web Worker version：`2356a9e2-f996-42ac-8bd0-c74720bfc75b`。
- 未手動觸發 AI 或 TTS；下一次排程會使用新版主持人與長度規則。

---

## [2026-08-02] 自架來源穩定性、完整對話稿與 Free Plan 驗證

### 摘要

修正 Podcast 生成時的文章來源路徑與故事覆蓋邏輯，保留腳本直接閱讀完整原始內容的設計，並
實際部署 Generation Worker、強制重跑 2026-08-02，確認文字與 Gemini TTS Workflow 沒有超過
Cloudflare Workers Free Plan 的單次 50 次外部 subrequest 限制。

### 來源與內容完整性

- 文章全文與討論內容只依序使用三台自架 Markdown reader：
  `https://create360.ai`、`http://git.glsoft.ai:8083`、`http://60.248.142.126:8083`。
- 自架 reader 不再接收 `JINA_KEY`／`Authorization`；runtime 不再呼叫 `r.jina.ai` 或 Firecrawl。
- 每篇故事獨立嘗試三台 reader，不會因前一篇 reader 失敗而啟動全域熔斷、跳過後續故事。
- RSS 僅負責提供候選故事清單；完整文章與評論仍經自架 reader 取得。
- Podcast 腳本仍直接讀取 `<raw-story-content>` 的完整原始素材；深度摘要不會取代腳本輸入。

### 對話稿節奏

- 對話段數改依實際成功取得內容的故事數計算，不再用原始候選清單估算。
- 每個故事至少完成一個由男女主持人共同參與的觀點交換；重要或有爭議的故事可展開 2–3 個來回。
- 每段集中討論一個故事，避免一段塞入多個故事造成內容快速跳過。
- 保留既有 Cordelia／David 主持人設定、繁體中文與 JSON Schema。

### 正式重跑驗證

- Generation Worker version：`ff0d4c0b-1f7b-46cf-b0f9-8fe7c42668f0`。
- 文字 Workflow 成功取得 7 則故事並完成腳本；沒有 `Too many subrequests` 或資源超限錯誤。
- 新腳本為 19 段、6,059 字純對話（含講者標記 6,116 字）；舊稿約 4,348 字，增加約 39%。
- 23 個 Gemini TTS segment 分成 5 個批次，每批最多 5 次外部請求；五批均一次成功。
- 音訊 Workflow 約 9 分鐘完成，R2 multipart 合併後音檔大小為 46,716,142 bytes，公開音檔回傳 HTTP 200。

### 驗證

- `pnpm check` 通過；保留既有 ESLint warnings，沒有新增 error。
- 公開文章與音檔均已確認可讀：
  [2026-08-02 文章](https://podcast.david888.com/post/2026-08-02)、
  [2026-08-02 音檔](https://r2.david888.com/2026/08/02/production/hacker-news-2026-08-02.mp3)。

---

## [2026-07-31] WebTalk 全站聊天室與 AI 對話

### 摘要

全站加入 WebTalk 333 聊天室與 AI 對話元件，訪客可在所有頁面使用同一個即時討論空間。

### 變更細節

- 根 layout 使用 WebTalk 的 `origin` scope，讓網站內所有頁面共用同一間聊天室。
- WebTalk 腳本以 Next.js `lazyOnload` 策略延後至頁面載入後再取得，不阻塞首屏渲染，也不增加
  Web Worker 的 SSR、KV 或 Workflow 成本。
- 保留 WebTalk 提供的 AI endpoint；使用摘要、AI 對話或 `@ai` 時，頁面文字與提問會由訪客瀏覽器
  傳送至該服務，應依網站隱私政策揭露此資料流。
- 新增 layout 整合 regression test，確認 WebTalk source、全站 room scope、AI endpoint 與延後載入
  策略不會被後續修改移除。

### 驗證

- `pnpm check`、`pnpm build`、`pnpm opennext` 全數通過。
- ESLint 維持 0 error，保留 6 個既有 warning。

---

## [2026-07-31] Podcast 播放進度分享

### 摘要

播放器新增「分享此刻」按鈕，可建立從目前播放位置開始的節目連結。

### 變更細節

- 行動裝置優先開啟系統原生分享面板；不支援原生分享時會複製連結。
- 分享連結使用 `#t=<秒數>`，例如 6:19 為 `#t=379`。開啟連結後會定位到該時間點，
  但不會自動播放。
- 使用 URL hash 而非 query string，因此秒數不會送往 Web Worker，也不會為每個播放
  位置建立獨立的 Edge cache key。
- 修正動態播放器延遲掛載時可能錯過初始 metadata 的時序問題，分享連結現在會在音訊
  元素掛載後可靠定位。
- 新增時間戳格式、連結生成與讀取的回歸測試，並納入既有 Web test command 與 CI。

### 驗證

- `pnpm check`、`pnpm build` 全數通過。
- ESLint 維持 0 error，保留 6 個既有 warning。

---

## [2026-07-31] Android 與 macOS PWA 安裝、離線導覽

### 摘要

網站現在可作為 Progressive Web App 安裝。Android 的 Chromium 瀏覽器可使用
「安裝／加入主畫面」；macOS 的 Chrome／Edge 可安裝為獨立視窗，Safari 則可使用
「加入 Dock」。

### 變更細節

- Manifest 新增穩定的 app ID，維持 standalone 顯示模式、繁中語系與 192／512px
  通用及 maskable icons。Manifest 以靜態資產提供，避免 OpenNext incremental cache
  保留舊 manifest 而使 Chromium 無法重新判斷安裝性。
- 根 layout 註冊 Service Worker，補上 Apple Web App metadata、`zh-TW` 文件語系，
  並使用 Next.js 15 的 viewport metadata 設定主題色。
- 新增由 Service Worker Cache Storage 提供的離線頁與 network-first 導覽 fallback；
  僅預先快取離線頁、manifest 與圖示，不快取每日文章或 Podcast 音檔，避免過期內容
  與不必要的裝置儲存量。fallback 不經 OpenNext 路由，避免舊版本的 dynamic route
  cache 回應遮蔽。
- 新增 PWA regression tests，並納入 `pnpm check` 與 GitHub Actions quality gate。
- Chrome 通過 installability 檢查時，首頁標題旁會顯示「安裝 App」按鈕並開啟原生
  安裝對話框，避免依賴不保證出現的瀏覽器自動邀請。

### 驗證

- `pnpm check`、`pnpm build`、`pnpm opennext` 全數通過。
- 本機正式建置確認 `/manifest.webmanifest` 與 `/sw.js` 均回傳 200，並驗證 Service
  Worker 會建立 HTML fallback response；
  manifest Content-Type 為 `application/manifest+json`。
- ESLint 維持 0 error，保留 6 個既有 warning。

---

## [2026-07-21] 靜態資源 Host 與 OpenAI API Key 環境變數彈性相容

### 摘要

調整 `NEXT_STATIC_HOST` 靜態資源網域為 `https://r2.david888.com`，並補強前端與腳本生成 Workflow 中的環境變數讀取相容性。

### 變更細節

- `wrangler.jsonc`：將 `NEXT_STATIC_HOST` 更新為 `https://r2.david888.com`。
- `app/page.tsx`：`ArticleCard` 的 `staticHost` 增加 `process.env.NEXT_STATIC_HOST` 備用讀取機制。
- `workflow/index.ts`：OpenAI SDK 初始化時新增 `OPENAI_API_SECRET` 與 `OPENAI_API_KEY` 的 fallback 相容處理。

---

## [2026-07-20] Web Worker 邊緣快取與 request-scoped KV 去重

### 摘要

啟用 Cloudflare Workers Cache，讓可公開的 HTML 與 RSS 能在 Worker invocation
之前由 Edge 回應；同時移除無上限的 isolate-global KV `Map`，避免完整 Podcast
script 長期累積而逼近 Free Plan 的 128MB 記憶體限制。

### 快取邊界

- `wrangler.jsonc` 啟用 Workers Cache 並關閉 cross-version sharing；HTML 的瀏覽器
  TTL 為 60 秒、Cloudflare Edge TTL 為 10 分鐘，另允許 30 分鐘 stale response
  與 1 天 stale-if-error。
- 新增外層 `worker.js` 包裝 OpenNext 產物。它會依最終 response 的 Content-Type
  判斷 representation，所有 `text/x-component` RSC payload 均強制
  `Cache-Control` 與 `Cloudflare-CDN-Cache-Control` 為 `private, no-store`。
- HTML 的 `Vary` 同時包含 `Accept`、RSC 與 Next Router headers，避免 Markdown、
  HTML 與 router representation 混用。RSS 使用相同 Edge policy。
- 非 2xx 頁面一律 `private, no-store`，避免尚未產生的 Podcast 或暫時性錯誤被
  Edge 固定成 404／錯誤頁。
- 修正既有 `app/__markdown` 被 Next.js 視為 private folder、導致
  `Accept: text/markdown` 永遠 404 的問題；內部 rewrite 改到可路由的
  `/agent-markdown`，HTML 與 Markdown 由 `Vary: Accept` 安全分流。
- 不使用 `s-maxage`，避免關閉 Workers Cache 的 stale-while-revalidate 行為。

### KV 與 OpenNext

- 首頁改用共用的 bounded pagination loader，不再保留一份重複 KV 讀取實作。
- 文章頁 metadata 與 page body 透過 React `cache()` 在單次 Server Component request
  內共用 KV 結果；不跨 request 保存 payload，也不依賴 Cloudflare isolate 壽命。
- RSS 與 variant routes 統一走 `getArticleByDate()`，移除剩餘的直接 KV reads。
- OpenNext regional cache 使用 purge-aware 預設 refresh mode，不再強制 lazy refresh。

### 驗證

- `pnpm check`：TypeScript 0 error、ESLint 0 error（6 個既有 warning），57 項測試
  全數通過；其中 14 項專門驗證 cache policy、Worker entry 與部署設定。
- OpenNext production build 與 Web Worker dry-run 通過；gzip 約 1694 KiB，低於
  Workers Free Plan 3 MiB 限制。
- 本機 Wrangler curl smoke：HTML 回傳 browser 60 秒／Edge 10 分鐘；RSC 回傳
  `private, no-store`；RSS 回傳 Edge 10 分鐘。

### 正式部署與量測

- 已部署 Web Worker version `09ceae33-2db5-4408-905c-91ad35e804f8`，並確認
  `https://podcast.david888.com` 已切換到新版。
- Production curl：首頁與 Markdown 均確認 `Cf-Cache-Status: HIT`；RSS 與
  status API 均確認 `MISS → HIT`。
- RSC 與不存在文章的 Markdown 404 均回傳 `Cf-Cache-Status: BYPASS` 與
  `private, no-store`，不會寫入 Edge cache。

---

## [2026-07-20] Next.js 與 production dependencies 安全更新

### 摘要

修補既有 Next.js App Router／React Server Components 安全風險，並更新相依的
Cloudflare adapter 與 production toolchain。Next.js 由 15.4.6 升至 15.5.20，
production audit 從 60 項降至 4 項，Critical 與 High 均降為 0。

### 版本與範圍

- Next.js `15.4.6 → 15.5.20`、React／React DOM `19.1.1 → 19.2.7`、
  `eslint-config-next` 同步至 15.5.20。
- `@opennextjs/cloudflare 1.6.5 → 1.20.1`、Wrangler `4.110.0 → 4.112.0`；
  OpenNext 官方支援 Next.js 15 最新 minor，雙 Worker 均重新 bundle 驗證。
- 同步更新 Cloudflare Puppeteer、Cheerio、Radix UI、Markdown、Tailwind 與 lint／
  TypeScript tooling，因此本次是受控 dependency refresh，不只是單一 Next patch。
- 保持 `ai` 4.3.19 與 `@ai-sdk/openai` 1.3.24 的既有 major，避免 AI 產生流程
  被非必要的 major migration 影響。
- Wrangler typegen 產生的 workerd runtime version 註解同步提交，確保
  `pnpm install --frozen-lockfile` 後工作樹可重現。

### 剩餘 audit findings

`pnpm audit --prod` 尚有 2 moderate、2 low，沒有 Critical／High：

- `jsondiffpatch` HTML formatter XSS（由 AI SDK 間接帶入；本專案未使用 formatter）。
- Next.js 內部 PostCSS stringify XSS（moderate，等待上游 dependency 更新）。
- AI SDK file upload whitelist bypass（low；本專案未提供 AI file upload）。
- `@ai-sdk/provider-utils` resource consumption（low，目前 advisory 無修補版本）。

### 驗證

- `pnpm install --frozen-lockfile`：通過，lockfile 可重現。
- `pnpm check`：通過；TypeScript 0 error、ESLint 0 error（6 個既有 warning）、
  38 項 Workflow／觸發腳本 tests 與 5 項 build/tooling gate tests 通過。
- OpenNext production build：Next.js 15.5.20、React 19.2.7、adapter 1.20.1 成功。
- Web Worker dry-run：gzip 1683.99 KiB；Generation Worker dry-run：297.74 KiB，
  皆低於 Workers Free Plan 3 MiB 限制。
- 本機 OpenNext Worker curl smoke：首頁、status API、RSS、API docs、API catalog、
  robots.txt 均回傳 200 且 MIME 正確。

官方依據：

- https://nextjs.org/blog/CVE-2025-66478
- https://nextjs.org/blog/security-update-2025-12-11
- https://nextjs.org/support-policy
- https://opennext.js.org/cloudflare

---

## [2026-07-20] 音訊合併改為 bounded-memory R2 Multipart

### 摘要

移除 Audio Workflow 最後一步的 whole-podcast buffering。原本會把所有 batch
完整讀入記憶體，再配置第二份 combined buffer；長音檔因此可能瞬間超過 Workers
Free Plan 的 128MB 記憶體限制。現在改用 R2 Multipart Upload 與 range stream，
Worker 不再持有整集音訊。

### 設計與恢復性

- 先以 R2 `head()` 取得 batch 大小，再將邏輯音訊重新規劃為 5 MiB 固定 Parts；
  最後一個 Part 才允許較小，並限制最多 10,000 Parts，符合 R2 multipart 規則。
- 每個 Part 由 R2 ranged `get()` 讀取來源，透過 `FixedLengthStream` 與原生
  `pipeTo()` 直接送入 `uploadPart()`；不呼叫 final batch 的 `arrayBuffer()`，也不
  建立整集 `Uint8Array`。
- Gemini WAV batch 的 44-byte headers 全部略過，只在邏輯輸出的最前方串流一個
  依總 PCM 長度產生的新 header，確保完成物件是單一有效 WAV，而不是多個 WAV
  檔案的直接串接。
- Multipart 建立後會把 `uploadId` 寫入 instance-specific R2 checkpoint。若
  Workflow step 在成功後重播，可恢復同一個 upload；每個 Part 使用 deterministic
  step name 與 part number，重試只覆寫該 Part。
- Complete step 先檢查最終物件的 `workflowInstanceId` metadata，處理「完成成功、
  step state 尚未提交」的重播情況；真正失敗時會 abort multipart 並刪除 checkpoint。
  成功後才清除 segment、batch 與 multipart 暫存物件。
- R2 官方會在 7 天後自動 abort 未完成的 multipart upload，覆蓋 create 成功但
  checkpoint 寫入前即中斷的極小 orphan window。

### 驗證

- 新增 MP3/WAV part layout、WAV RIFF header、range streaming、R2 part 上限與
  final merge 禁止 whole-buffer regression tests。
- `pnpm check`：通過；TypeScript 0 error、ESLint 0 error（6 個既有 warning）、
  38 項 Workflow／觸發腳本 tests 與 5 項 build/tooling gate tests 通過。
- Generation Worker dry-run：成功，gzip 274.74 KiB，未新增 binding 或 dependency。

官方依據：

- https://developers.cloudflare.com/r2/objects/upload-objects/
- https://developers.cloudflare.com/r2/api/workers/workers-api-reference/
- https://developers.cloudflare.com/workers/runtime-apis/streams/transformstream/

---

## [2026-07-20] Workflow subrequest、重試與持久化狀態最佳化

### 摘要

針對 Cloudflare Workers Free Plan 的 50 個外部 subrequests、100MB Workflow
instance state 與重試成本，將大型來源抓取拆成可獨立恢復的步驟，統一昂貴操作的
重試政策，並以 deterministic R2 checkpoint 避免 AI/TTS 成功結果被整批重做。

### 變更內容

- Hacker News 等來源從「每個來源一個 step」改為「每篇故事一個 step」。單篇故事
  即使走完 3 個 Jina 節點及 Firecrawl fallback，含一次 Workflow retry 的最壞值
  仍低於 Free Plan 的 50 個外部 subrequests。
- 原始文章不再直接成為大型 step output。每篇內容先寫入強一致 R2，step state
  只保存短 object key；checkpoint 保留 4 天，後續每日 Workflow 清除過期 prefix，
  覆蓋 Free Plan 已完成 instance 的 3 天狀態保留期。
- 文字 AI 呼叫關閉 SDK 內層 retry，Workflow step 總 attempts 設為 2；以 Podcast
  script 生成為例，最壞呼叫數由 `5 × 4 = 20` 降為 `2 × 1 = 2`。
- TTS 移除 batch 內的手動 retry loop。每個 segment 與 batch 使用包含 Workflow
  instance ID 的 deterministic R2 key；step retry 只重做缺少的片段，不會重做已
  checkpoint 的成功片段。
- 最終音檔加入 `workflowInstanceId` R2 metadata。若 merge step 在 upload 後重播，
  可辨識同一 instance 已完成；不同 force rerun 仍會正確覆寫最終音檔。
- Reddit 跨天去重改為 14 天 TTL 的小型索引。首次部署會相容讀取近 7 天 script
  建立索引，之後每日由 7 次完整 script KV reads 降為 1 次 index read。
- Workflow 日期與 `generatedAt` 改由 durable `event.timestamp` 推導，跨午夜 replay
  不會改變日期、step 名稱或 object key。
- 限制 AI 輸出最多 40 行對話、每行 2,000 字，確保 TTS steps 與暫存物件數量有界。
- Script Workflow 最終 output 改為 script/audio key 與計數摘要；Audio Workflow
  的 load step 只持久化 dialogue，不再重複保存 blog、stories 與 summaries。

### 驗證結果

- `pnpm check`：通過；TypeScript 0 error、ESLint 0 error（6 個既有 warning）。
- Workflow tests：30 項通過，其中新增 8 項 retry/checkpoint/index regression tests。
- Build/tooling tests：5 項通過。
- Generation Worker dry-run：成功，gzip 約 273 KiB。

### 後續

最終 `merge audio batches` 的 128MB OOM 風險已在同日後續的 bounded-memory R2
Multipart 變更中完成處理。

---

## [2026-07-20] TypeScript 修復與前後端 Build Gate

### 摘要

修復專案既有的 10 個 TypeScript 錯誤，移除 Next.js 跳過 lint／型別錯誤的設定，
並新增本機統一檢查指令與 GitHub Actions。現在 push 到 `main` 或建立 PR 時，會
自動驗證前端 OpenNext bundle 與 Generation Worker bundle。

### 根因與修復

- `NEXT_STATIC_HOST` 只存在部署環境，未納入根 `wrangler.jsonc`，導致 Wrangler
  無法產生正確 `CloudflareEnv`；現在已版本化該 binding 並重新產生
  `cloudflare-env.d.ts`。
- `mapScriptToArticle()` 會回傳 `variant`，但 `Article` 契約漏掉此欄位；現在以
  optional field 保持舊 KV 資料相容。
- Audio Workflow 將 `Uint8Array.buffer` 傳入 R2，使新版 TypeScript 將型別擴大
  為可能包含 `SharedArrayBuffer`；現在直接傳遞 `Uint8Array` view，移除不安全的
  `as ArrayBuffer`。
- 移除 `next.config.mjs` 的 `ignoreBuildErrors` 與 `ignoreDuringBuilds`，正式 build
  不再隱藏型別或 lint failure。
- 移除 ESLint 9 已停用且與 `eslint.config.mjs` 重複的 `.eslintignore`。
- 將 `.node-version` 升級為 Node.js 24，並在 `package.json` 宣告 Node.js 22+
  requirement，符合目前 Wrangler 的 runtime 要求。
- 修正 `postinstall` 呼叫未設定的 `simple-git-hooks` 所造成的乾淨安裝失敗；現在
  只執行 Cloudflare typegen，並以小型 normalization script 清除產生檔尾端空白。

### 新增 Build Gate

```bash
# 一次執行 lint、typecheck 與所有本機 gate tests
pnpm check

# 分別執行
pnpm typecheck
pnpm test:build-gate
pnpm opennext
pnpm exec wrangler deploy --dry-run
pnpm exec wrangler deploy --cwd worker --dry-run
```

`.github/workflows/quality-gate.yml` 會在 push／PR 執行 frozen-lockfile 安裝、lint、
typecheck、22 項 Workflow tests、5 項 build/tooling gate tests、OpenNext production build，
以及前後端兩個 Wrangler dry-run。CI 僅使用 read-only repository permission，不含
任何 production Secret 或自動部署權限。

### 驗證結果

- `pnpm typecheck`：0 error（原 10 個錯誤已清除）。
- `pnpm check`：通過；ESLint 0 error，保留 6 個既有 warning。
- `pnpm install --frozen-lockfile`：Node.js 24 下通過，postinstall 可重現且不留下
  generated diff。
- `pnpm build`：通過，且輸出確認執行 lint 與型別檢查。
- `pnpm opennext`：Cloudflare frontend production bundle 成功。
- Frontend Worker dry-run：成功，gzip 約 1.74 MiB。
- Generation Worker dry-run：成功，gzip 約 272 KiB。

---

## [2026-07-20] Workflow 認證、冪等防重與 Cloudflare Secrets 遷移

### 摘要

生成 Worker 的公開 `POST /workflow` 原本沒有實作認證，任何知道網址的人都能
啟動 AI 文稿與 TTS 工作。本次加入 Bearer Token 保護、輸入驗證、確定性的
Workflow instance ID 與安全的手動重跑腳本，同時將部署設定中的 AI/TTS 明文
金鑰遷移到 Cloudflare Secrets。

### 變更內容

#### 1. 保護公開 Workflow 入口

- `POST /workflow` 必須提供 `Authorization: Bearer <token>`。
- 正式環境未設定 `API_SECRET_TOKEN` 時採 fail-closed，回傳 `503`，不會在無驗證
  狀態下繼續執行。
- Token 缺少或錯誤時回傳 `401`；非 `POST` 請求回傳 `405`。
- JSON body 與 query string 經 schema 驗證；格式錯誤、無效日期及不支援的參數
  不會啟動 Workflow。
- Cloudflare Cron 與 Script → Audio 的內部 Workflow binding 不經公開 HTTP
  入口，因此不需要 Bearer Token。

#### 2. 冪等與防止重複付費工作

- 一般執行依環境、日期、variant 與 phase 產生固定 Workflow instance ID。
- Cron、手動請求或網路重送同時抵達時，重複的 instance 會回傳既有工作，不再
  建立第二份 AI/TTS 工作。
- `force` 重跑必須使用 `Idempotency-Key`；相同 key 可以安全重送，不同 key 才會
  建立新的刻意重跑。
- Audio Workflow ID 由 parent Script Workflow instance ID 派生，避免 step retry
  重複建立聲音工作。
- 移除原本只有五分鐘有效且採 eventual-consistent KV 的重複鎖定，改由 Cloudflare
  Workflow instance ID 提供建立時的唯一性。

#### 3. 首次設定與日常重跑指令

```bash
# 首次產生本機 Token（不會把 Token 印到終端）
pnpm workflow:setup --worker-url https://your-generation-worker.workers.dev

# 將同一組 Token 寫入 Cloudflare API_SECRET_TOKEN
pnpm workflow:secret

# 重新產生文稿，完成後自動接續聲音
pnpm workflow:run --today 2026-07-20 --force

# 只重新產生聲音
pnpm workflow:audio --today 2026-07-20
```

Token 儲存在 `.env.workflow.local`，檔案權限為 `0600` 且已被 Git 忽略，不需背誦
或放入指令參數。建議另外保存於密碼管理器。

#### 4. Token 遺失與輪換

```bash
pnpm workflow:setup \
  --worker-url https://your-generation-worker.workers.dev \
  --rotate
pnpm workflow:secret
```

第二個指令成功後舊 Token 立即失效。若上傳失敗，可直接重跑
`pnpm workflow:secret`；Cron 與內部 Workflow binding 不受 Token 輪換影響。

#### 5. AI/TTS 金鑰安全遷移

- `GEMINI_TTS_API_KEY` → `GEMINI_TTS_API_SECRET`
- `OPENAI_API_KEY` → `OPENAI_API_SECRET`
- `OPENAI_TTS_API_KEY` → `OPENAI_TTS_API_SECRET`
- 程式暫時保留舊名稱 fallback，避免既有環境在遷移期間中斷；新部署與文件統一
  使用 `*_SECRET`。
- `worker/wrangler.example.jsonc` 不再包含任何 API Key placeholder，且設定
  `keep_vars: false`，由版本化設定完整管理非敏感 vars。
- 新增遷移腳本 `pnpm workflow:migrate-secrets`，只有 Cloudflare Secret 上傳成功
  後才會移除本機明文值，且不會輸出金鑰內容。

#### 6. 測試與上線驗證

- 新增 17 項認證、輸入解析與冪等單元測試。
- 新增 5 項手動觸發腳本測試，共 22 項全部通過。
- ESLint 通過，保留 6 個與本次變更無關的既有 warning。
- TypeScript 仍有 10 個先前已存在的錯誤，將在下一階段修復 build gate；本次沒有
  新增 TypeScript 錯誤。
- 生產 smoke test：未授權請求回傳 `401`；正確 Token 搭配刻意無效 JSON 回傳
  `400`，確認認證有效且未啟動任何 Workflow。
- 2026-07-20 首次上線版本：`8226f868-78a5-48cc-ac21-dd3dadb240c8`。

### 安全提醒

舊設定曾讓 AI/TTS 金鑰出現在部署輸出。雖然 Worker 已改用 Cloudflare Secrets，
仍應在對應供應商後台輪換舊金鑰，再更新 `GEMINI_TTS_API_SECRET`、
`OPENAI_API_SECRET` 與 `OPENAI_TTS_API_SECRET`。

---

## [2026-07-08] 播放器懸浮固定與 RSS 格式最佳化

### 🎯 最佳化與修復目標
解決網頁播放器無法固定在最上方的問題、修改頁尾（Footer）的商標與版權聲明，並調整 RSS XML 的產生結構，解決 YouTube Podcast RSS 匯入時因描述過長而出現的警告訊息，也讓聽眾在 Apple Podcasts 等 App 收聽時能直接點選連結回到網站原文。

### 📝 變更內容
#### 1. 網頁播放器懸浮固定修復 (`components/article-card.tsx`)
- **問題**: 之前版本在 `Card` 元件加上了 `overflow-hidden`，這會限制子元素的粘性定位 (`position: sticky`)，導致播放器無法在滾動時固定於最上方。
- **修復**:
  - 移除了卡片外層的 `overflow-hidden`。
  - 將播放器容器 `CardContent` 的樣式設定為 `sticky top-0 z-30 bg-white/90 backdrop-blur-md border-y border-zinc-200/30`。
  - 在卡片底部 `CardFooter` 元件加上 `rounded-b-lg`，以維持圓角外觀。

#### 2. 頁尾版權聲明調整 (`app/layout.tsx`)
- **修復**: 移除了原有的 Hacker News 關聯聲明，將頁尾文字修改為：
  > 由 [david888.com](https://david888.com) 製作

#### 3. RSS 格式與描述長度最佳化 (`app/rss.xml/route.ts`)
- **解決 YouTube 描述過長警告**：RSS `description` 調整為 `[回連連結] + [極簡摘要]`，沒有極簡摘要時只擷取前 300 個字元作為預覽，避免觸發 YouTube 的 5,000 字元長度警告。
- **Apple Podcasts 回連連結支援**: 在 RSS 產生的 `<description>` (純文字) 與 `<content:encoded>` (HTML) 最頂部，置頂顯示 `"詳細網頁版與參考連結：https://podcast.david888.com/post/YYYY-MM-DD"`。
- **精簡 HTML 內文**: `<content:encoded>` 改為極簡的 `[網頁回連] + [極簡摘要] + [相關連結列表]`，大幅縮減 Feed 體積並防止 YouTube 讀取過長 HTML 出錯。
- **程式碼整理**：移除 `app/rss.xml/route.ts` 中不再使用的 `markdown-it` 套件引用。

---

## [2026-07-08] RSS CORS 與 Cloudflare 部署指令修正

### 摘要
本次修正兩個實際部署問題：
- `https://podcast.david888.com/rss.xml` 缺少 CORS headers，導致前端瀏覽器直接抓取 RSS 時容易被 CORS 擋住。
- Cloudflare Web 正式部署若使用 `pnpm deploy`，在 `pnpm@10` 下會被解讀成 workspace deploy 子命令，無法執行 `package.json` 中定義 of deploy script。

### 變更內容
#### 1. 為 `rss.xml` 補上 CORS headers
在 `app/rss.xml/route.ts` 補上 `Access-Control-Allow-Origin: *`、`Access-Control-Allow-Methods: GET, HEAD, OPTIONS`、`Access-Control-Allow-Headers: Content-Type, Accept`。同時新增 `OPTIONS` handler。
#### 2. 釐清正確 Web 部署指令
將部署指令修正為 `pnpm run deploy`，排除 `pnpm deploy` 的歧義。
#### 3. 修正文件與腳本
同步修正 `README.md`、`deploy-to-cloudflare.sh`、`setup-env-vars.sh` 與 `docs/DOCS-INDEX.md` 中的部署說明。

---

## [2026-07-07] Agent Discovery / robots.txt / Markdown for Agents

### 摘要
為 `https://podcast.david888.com` 補齊 agent-facing discovery 能力，讓站點能更明確地向搜尋引擎、AI crawler、與自動化 agent 宣告可抓取範圍、API 發現入口、Agent Skills index，以及 Markdown 回應能力。本次也同步修正 lint 範圍。

### 變更內容
#### 1. 補上標準化 `robots.txt`
新增根路徑 `robots.txt`，支援 `GPTBot`、`OAI-SearchBot`、`Claude-Web`、`Google-Extended` 與 `*` 的抓取規則。
#### 2. 補上 AI content usage preferences
在 `robots.txt` 新增 `Content-Signal: ai-train=no, search=yes, ai-input=yes`。
#### 3. 首頁加上 `Link` response headers
回傳 `api-catalog`、`service-desc`、`service-doc` 與 `status` 關係。
#### 4. 發佈 API catalog
新增 `/.well-known/api-catalog`、`/openapi.json`、`/api/status` 與 `/docs/api`。
#### 5. 發佈 Agent Skills Discovery index
新增 `/.well-known/agent-skills/index.json` 與 `/.well-known/agent-skills/{slug}`。
#### 6. 支援 Markdown for Agents
首頁與文章頁已支援 `Accept: text/markdown`。
#### 7. lint scope 收斂
調整 ESLint ignore 規則，排除 `**/*.md` 與 `tests/**/*`。

---

## [2026-04-24] Bing 背景與 Bento 視覺最佳化

### 概述
本次更新加入動態 Bing 桌布背景功能，並運用 Bento 設計風格調整前端介面視覺。

### 新增功能
#### 1. 動態 Bing 背景
- **呼吸動畫**：圖片載入後套用平滑淡入與 Ken Burns 效果縮放動畫。
- **隨機桌布**：載入時隨機從 GitHub 源抓取歷史桌布。
- **開關控制**：右上角新增切換按鈕，預設為開啟，支援 `localStorage` 偏好記憶。
#### 2. Bento 視覺風格最佳化
- **毛玻璃效果 (Glassmorphism)**：為文章卡片與 UI 組件加入 `backdrop-blur` 與半透明背景。
- **現代字體**：加入 `Inter` 字體，調整間距與標題層次，卡片加入柔和邊框與陰影。

---

## [2026-04-14] TTS 引擎與 Workflow 穩定性修復

### 🎯 修復目標
解決語音合成（TTS）引擎失效、環境變數設定錯誤、Workflow 重複觸發，以及 Podcast 標題偶爾未經 LLM 調整的問題。

### 📝 主要變更
#### 1. 標題美化與故障切換 (Fail-safe)
- **標題自動補位機制 (`workflow/index.ts`)**: 若偵測到標題缺失，會額外發起一個極輕量的 LLM 請求產出 SEO 驚悚標題。
- **Fallback 標示調整 (`lib/utils.ts`)**：新增 `[備用標題]` 前綴。
#### 2. TTS 引擎修復與最佳化
- **Gemini TTS 模型名稱校正**：修正模型名稱為 `gemini-2.5-flash-preview-tts`。
#### 3. Workflow 穩定性增強
- **防止重複觸發 Audio Workflow**: 新增 KV 狀態鎖定 (Dedup Lock)，防止 5 分鐘內重複觸發。
- **API 路由精確化**: 修正 `/workflow` 路由判斷。

---

## [2026-04-08] RSS 日期排序修正

### 摘要
修正 `https://podcast.david888.com/rss.xml` 在 Pocket Casts 等 Podcast App 中未依節目日期穩定排序的問題。

### 變更內容
#### 1. 導入穩定時間戳
在 `lib/utils.ts` 新增 `getArticleTimestamp()`，優先使用既有穩定時間戳，或回退到節目日期。
#### 2. RSS 改用穩定日期
RSS item `date` 與 `enclosure` 的 `?t=` 參數皆改用穩定時間，不再於每次 feed 重建時刷新。
#### 3. Workflow 寫入 `generatedAt`
在產生的腳本資料中寫入 `generatedAt: Date.now()`，保有固定生成時間。
#### 4. 收斂重複 mapping 邏輯
將文章頁與 RSS 的 `mapScriptToArticle()` 時間格式同步。
#### 5. 額外調整
在 `wrangler.jsonc` 補上 `account_id`，防止多帳號部署失敗。

---

## [2025-10-31] 新聞來源擴充實作

### 🎯 新增功能概覽
為 Hacker News Podcast 系統新增三個新聞來源：
1. **GitHub Trending** - 熱門開源專案（使用 DeepWiki 增強內容）
2. **Product Hunt** - 新產品發布
3. **Dev.to** - 技術文章 Top 10

### 📝 主要變更
#### 1. 類型定義更新 (`types/story.d.ts`)
擴充了 `Story` 介面以支援多種來源（`source`、`sourceUrl`、`description` 等）。
#### 2. 來源擷取函式 (`workflow/utils.ts`)
新增 `getGitHubTrendingStories()`（轉換為 DeepWiki URL 並透過 Jina 爬取）、`getProductHuntStories()`（取前 5 產品）、`getDevToStories()`（取前 10 技術文章）與 `getAllStories()`（並行聚合所有來源）。
#### 3. 內容處理與提示詞更新
- `getHackerNewsStory()` 會依來源使用不同的內容取得方式。
- 更新 `summarizeStoryPrompt` AI 提示詞以處理多種來源類型。
#### 4. 工作流程整合
`workflow/index.ts` 從抓取單一 HN 改為執行 `getAllStories()` 聚合。
