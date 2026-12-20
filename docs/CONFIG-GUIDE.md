# 設定指南

> 📖 **文件導覽**：[← 回到 README](../README.md) | [安全指南](./SECURITY.md) | [RSS 修復指南](./RSS-FIX-GUIDE.md)

本文件提供詳細設定說明，包括天數限制、環境變數與網域對應等內容。

---

## 📅 天數限制設定

### 為什麼需要限制天數？

Cloudflare Workers 對每次調用有 **subrequest 限制**：

- **免費方案**: 最多 50 個子請求
- **付費方案**: 最多 1000 個子請求

每次從 KV 讀取資料都算一個子請求。如果 `keepDays` 設定過大（例如 3650 天），可能導致：

```
Error: Too many API requests by single worker invocation.
```

### 設定檔位置

編輯 `config.ts`：

```typescript
// 首頁顯示的天數 (以分頁形式呈現)
export const keepDays = 60

// RSS 保留天數 (提供最近 90 天 / 一季之最新節目)
export const rssDays = 90

// Sitemap 永久收錄所有歷史集數（全量無天數上限）
export const sitemapDays = Number.POSITIVE_INFINITY
```

### 設定說明

| 設定項目        | 預設值 | 建議範圍  | 用途     | 說明                                 |
| ------------- | ------ | --------- | -------- | ------------------------------------ |
| `keepDays`    | 60 天  | 30-90 天  | 首頁顯示 | 搭配分頁與精簡 Catalog 索引，首頁正常僅需 1 次 KV 讀取 |
| `sitemapDays` | 無上限 | 365 天-無上限 | SEO 最佳化 | 由日期索引產生，不影響日常首頁載入 |
| `rssDays`     | 90 天  | 30-90 天  | Podcast 訂閱 | 搭配精簡 Catalog 索引重建，避免逐篇讀取完整 script |

### 建議設定方案

#### 🚀 快速載入方案（免費方案推薦）

適合：剛開始使用、希望最快載入速度

```typescript
export const keepDays = 7 // 一週內容，最快載入
export const sitemapDays = 90 // 三個月 SEO 覆蓋
export const rssDays = 7 // 一週 RSS
```

**優點**：

- 載入速度最快
- 完全不會觸發限制
- 適合免費方案

**缺點**：

- 歷史內容較少
- SEO 覆蓋較短

#### ⚖️ 平衡方案（推薦）

適合：一般使用、希望平衡速度和內容

```typescript
export const keepDays = 30 // 一個月內容
export const sitemapDays = 365 // 一年 SEO 覆蓋
export const rssDays = 10 // 十天 RSS
```

**優點**：

- 載入速度適中
- 內容覆蓋充足
- 免費方案可用

**缺點**：

- 需要確保免費方案限制（50 次）

#### 💪 最大內容方案（付費方案）

適合：付費使用者、需要最多歷史內容

```typescript
export const keepDays = 90 // 三個月內容
export const sitemapDays = 730 // 兩年 SEO 覆蓋
export const rssDays = 30 // 一個月 RSS
```

**優點**：

- 內容覆蓋最全
- SEO 效果最好

**缺點**：

- 需要付費方案
- 載入速度較慢

### 如何修改設定

1. **編輯設定檔**：

   ```bash
   vim config.ts
   # 或使用你喜歡的編輯器
   ```

2. **修改對應的值**：

   ```typescript
   export const keepDays = 30 // 改成你想要的天數
   ```

3. **重新部署**：

   ```bash
   pnpm run deploy:worker  # 部署 Worker
   pnpm run deploy         # 部署 Web 應用
   ```

4. **驗證**：
   開啟網站，檢查是否正常顯示

---

## 🌐 環境變數設定

### Worker 應用環境變數

| 變數名                      | 說明             | 範例值                                            | 必需 |
| --------------------------- | ---------------- | ------------------------------------------------- | ---- |
| `WORKER_ENV`                | 執行環境         | `production`                                      | ✅   |
| `HACKER_NEWS_WORKER_URL`    | 後端 Worker 網域 | `https://your-worker.workers.dev` ⚠️ **不要公開** | ✅   |
| `HACKER_NEWS_R2_BUCKET_URL` | R2 公開 URL      | `https://podcast.david888.com`                    | ✅   |
| `LLM_PRIMARY_API_KEY`       | 主要 LLM API 金鑰（Cloudflare Secret） | `sk-...`                       | ✅   |
| `LLM_PRIMARY_BASE_URL`      | 主要 LLM API 端點 | `https://api.openai.com/v1`                       | ✅   |
| `LLM_PRIMARY_MODEL`         | 主要 LLM 模型 | `gpt-4o-mini`                                     | ✅   |
| `LLM_PRIMARY_THINKING_MODEL` | 主要 LLM 思考模型 | `gpt-4o-mini`                                  | ⭕   |
| `TTS_PROVIDER`              | 語音合成提供者   | `gemini` / `openai` / `minimax` / `edge`          | ⭕   |
| `AUDIO_SPEED`               | TTS 語速倍數     | `1.3`（快 30%）範圍：`0.25`-`4.0`                 | ⭕   |

### LLM fallback 設定

LLM 文字產生支援 primary 加上最多 10 組 fallback。每一個 AI 操作都會依序嘗試 primary、`LLM_FALLBACK_1`、`LLM_FALLBACK_2`……，成功後停止；因此主要金鑰失效或某個端點回傳 `400 Bad Request` 時，Workflow 可以繼續產生內容。

每組 fallback 使用以下變數：

```text
LLM_FALLBACK_1_API_KEY          # Cloudflare Secret，必填
LLM_FALLBACK_1_BASE_URL         # 選填，省略時沿用 LLM_PRIMARY_BASE_URL
LLM_FALLBACK_1_MODEL            # 選填，省略時沿用 LLM_PRIMARY_MODEL
LLM_FALLBACK_1_THINKING_MODEL   # 選填，省略時沿用該組 MODEL
```

將 `1` 改成 `2` 到 `10` 即可加入更多組。金鑰請使用 Secret，不要放入已提交的 `wrangler.jsonc`：

```bash
pnpm exec wrangler secret put --cwd worker LLM_FALLBACK_1_API_KEY
```

舊版的 `OPENAI_API_SECRET`、`OPENAI_API_KEY`、`LLM_FALLBACK_1_API_SECRET` 與 `LLM_FALLBACK_1_KEY` 仍可相容讀取。這個 fallback 只涵蓋摘要、腳本、標題、文章與 intro 的文字 LLM；TTS 仍依 `TTS_PROVIDER` 的設定執行。

### Web 應用環境變數

| 變數名                 | 說明         | 範例值                         | 必需 |
| ---------------------- | ------------ | ------------------------------ | ---- |
| `NEXTJS_ENV`           | 執行環境     | `production`                   | ✅   |
| `NEXT_PUBLIC_BASE_URL` | 前端網站網域 | `https://podcast.david888.com` | ✅   |
| `NEXT_STATIC_HOST`     | R2 CDN 網域  | `https://r2.david888.com`      | ✅   |

### 環境變數用途說明

#### `HACKER_NEWS_WORKER_URL`

- **設定在**: Worker 應用
- **用途**：Workflow 內部呼叫後端 Worker API（例如音訊合併）
- **範例**: `https://your-worker.workers.dev`
- **如何取得**：部署 Worker 後，由 Cloudflare 提供網域
- **安全說明**：URL 本身不是憑證；公開入口仍由 Bearer Token 保護。避免在文件中使用真實 URL，可減少掃描與無效請求。

#### `HACKER_NEWS_R2_BUCKET_URL`

- **設定在**: Worker 應用
- **用途**：Workflow 將音訊檔案路徑寫入 KV 時使用
- **範例**: `https://podcast.david888.com`
- **如何取得**：
  1. 在 Cloudflare R2 設定自訂網域
  2. 或使用 R2 的公開 URL

#### `NEXT_PUBLIC_BASE_URL`

- **設定在**: Web 應用
- **用途**：產生 RSS、Sitemap、OpenGraph 等絕對 URL
- **範例**: `https://podcast.david888.com`
- **注意**：必須是網站網域，不是 Worker 網域

#### `NEXT_STATIC_HOST`

- **設定在**: Web 應用
- **用途**：前端播放器與 RSS 組合音訊檔案完整 URL
- **範例**: `https://r2.david888.com`
- **組合方式**: `NEXT_STATIC_HOST + '/' + audio`

### 網域對應關係

```
你的架構：

1. 前端網站: https://podcast.david888.com
   ├─ 環境變數: NEXT_PUBLIC_BASE_URL=https://podcast.david888.com
   └─ 環境變數: NEXT_STATIC_HOST=https://r2.david888.com

2. 後端 Worker: https://your-worker.workers.dev (⚠️ 保密)
   ├─ 環境變數: HACKER_NEWS_WORKER_URL=https://your-worker.workers.dev
   └─ 環境變數: HACKER_NEWS_R2_BUCKET_URL=https://r2.david888.com

3. R2 儲存：透過自訂網域 https://r2.david888.com 存取
```

### 如何設定環境變數

#### 方法一：使用腳本（推薦）

```bash
./setup-env-vars.sh
```

依提示輸入各項設定。

#### 方法二：手動設定

```bash
# Worker 應用
pnpx wrangler secret put --cwd worker HACKER_NEWS_WORKER_URL
# 輸入: https://your-worker.workers.dev (使用你自己的 Worker URL)

pnpx wrangler secret put --cwd worker HACKER_NEWS_R2_BUCKET_URL
# 輸入: https://podcast.david888.com

# Web 應用
pnpx wrangler secret put NEXT_PUBLIC_BASE_URL
# 輸入: https://podcast.david888.com

pnpx wrangler secret put NEXT_STATIC_HOST
# 輸入: https://podcast.david888.com
```

### 驗證環境變數

```bash
# 列出 Worker 環境變數
pnpx wrangler secret list --cwd worker

# 列出 Web 環境變數
pnpx wrangler secret list
```

### 常見錯誤

#### ❌ 錯誤 1: CORS 錯誤

**症狀**：前端無法播放音訊，瀏覽器主控台顯示 CORS 錯誤

**原因**: R2 CORS 未正確設定

**解決**:

1. 進入 Cloudflare Dashboard → R2 → 你的 Bucket
2. 點擊 Settings → CORS Policy
3. 新增：
   ```json
   [
     {
       "AllowedOrigins": [
         "https://podcast.david888.com"
       ],
       "AllowedMethods": [
         "GET"
       ]
     }
   ]
   ```

#### ❌ 錯誤 2：音訊 URL 404

**症狀**：音訊檔案無法存取，回傳 404

**原因**: `NEXT_STATIC_HOST` 與 `HACKER_NEWS_R2_BUCKET_URL` 不一致

**解決**：確認兩者指向同一個網域（R2 公開 URL）

#### ❌ 錯誤 3: RSS Feed 連結錯誤

**症狀**：RSS 中的連結指向錯誤網域

**原因**: `NEXT_PUBLIC_BASE_URL` 設定錯誤

**解決**：確認設定為網站網域，而不是 Worker 網域

---

## 🎙️ TTS 語速設定

### AUDIO_SPEED 參數說明

`AUDIO_SPEED` 控制支援語速調整之 TTS 提供者（OpenAI、Minimax 與 Edge TTS；Gemini TTS 忽略此參數並固定使用自然語速），讓你可以調整 Podcast 的節奏。

#### 設定位置

在 `worker/wrangler.jsonc` 中設定：

```jsonc
{
  "vars": {
    "AUDIO_SPEED": "1.3" // 快 30%
  }
}
```

#### 參數範圍與效果

| 倍速  | 效果     | 適用場景                     | 推薦度  |
| ----- | -------- | ---------------------------- | ------- |
| `0.5` | 慢 50%   | 學習、精聽                   | ⭕      |
| `1.0` | 正常速度 | 標準播放                     | ✅      |
| `1.1` | 快 10%   | 稍快，自然                   | ✅      |
| `1.3` | 快 30%   | **預設值**，效率與清晰度平衡 | ⭐ 推薦 |
| `1.5` | 快 50%   | 快速瀏覽                     | ✅      |
| `2.0` | 快 100%  | 極速，可能影響理解           | ⚠️      |

#### 不同 TTS 提供者的支援

| TTS Provider    | 支援 AUDIO_SPEED | 預設值 | 備註                              |
| --------------- | ---------------- | ------ | --------------------------------- |
| **Gemini TTS**（預設） | 否（固定自然語速） | `1.0` | 多組 API Key 自動故障轉移          |
| **OpenAI TTS**  | ✅               | `1.3`  | 使用倍數格式（範圍 0.25-4.0）     |
| **Minimax TTS** | ✅               | `1.1`  | 使用倍數格式                      |
| **Edge TTS**（手動啟用） | ✅       | `+10%` | 僅在 `TTS_PROVIDER=edge` 時使用；支援百分比（如 `+10%`）或倍率自動轉換（如 `1.3` → `+30%`） |

#### 修改語速步驟

1. **編輯設定檔**：

   ```bash
   vim worker/wrangler.jsonc
   ```

2. **修改 AUDIO_SPEED 值**：

   ```jsonc
   "vars": {
     "AUDIO_SPEED": "1.5"  // 改成你想要的倍速
   }
   ```

3. **重新部署 Worker**：

   ```bash
   pnpm run deploy:worker
   ```

4. **驗證**：
   下次產生的 Podcast 會使用新的語速

#### 語速對文稿長度的影響

調整語速可以讓你在相同播放時長內容納更多內容：

| 原始時長 | 1.0x    | 1.3x（預設） | 1.5x    | 節省時間   |
| -------- | ------- | ------------ | ------- | ---------- |
| 30 分鐘  | 30 分鐘 | **23 分鐘**  | 20 分鐘 | 7-10 分鐘  |
| 45 分鐘  | 45 分鐘 | **35 分鐘**  | 30 分鐘 | 10-15 分鐘 |
| 60 分鐘  | 60 分鐘 | **46 分鐘**  | 40 分鐘 | 14-20 分鐘 |

**建議**：使用 1.3 倍速可以：

- 縮短 23% 的播放時間
- 讓文稿可以更長、內容更豐富
- 保持良好的聽感和理解度

---

## 🔄 完整部署流程

### 1. 修改設定

```bash
# 編輯天數設定
vim config.ts
```

### 2. 設定環境變數

```bash
# 使用腳本
./setup-env-vars.sh

# 或手動設定
pnpx wrangler secret put --cwd worker HACKER_NEWS_WORKER_URL
pnpx wrangler secret put --cwd worker HACKER_NEWS_R2_BUCKET_URL
pnpx wrangler secret put NEXT_PUBLIC_BASE_URL
pnpx wrangler secret put NEXT_STATIC_HOST
```

### 3. 部署應用

```bash
# 先部署 Worker（重要：讓環境變數生效）
pnpm run deploy:worker

# 再部署 Web 應用
pnpm run deploy
```

### 4. 驗證部署

```bash
# 檢查 Worker (使用你自己的 Worker URL)
curl https://your-worker.workers.dev

# 檢查 Web
curl https://podcast.david888.com

# 檢查 RSS
curl https://podcast.david888.com/rss.xml
```

### 5. 測試功能

1. 開啟網站首頁
2. 檢查 Podcast 清單是否顯示
3. 測試音訊播放
4. 檢查 RSS 訂閱

---

## 🔒 安全建議

### ⚠️ 重要：保護 Workflow 觸發權限

Worker URL 本身不是憑證。`POST /workflow` 已使用 Bearer Token 保護；Token
洩漏後，外部人員可能：

- 觸發 workflow 產生 Podcast
- 消耗你的 API 配額（OpenAI、TTS 等）
- 產生不必要的成本
- 可能觸發 Cloudflare Workers 的限制

**解決方案**：

#### 1. 避免在公開文件中揭露 Worker URL

❌ **錯誤做法**：

```markdown
我的 Worker URL: https://daily-podcast-worker.oobwei.workers.dev
```

✅ **正確做法**：

```markdown
我的 Worker URL: https://your-worker.workers.dev
```

#### 2. 設定已實作的 API 認證

建立並設定金鑰：

```bash
pnpm workflow:setup --worker-url https://your-generation-worker.workers.dev
pnpm workflow:secret
```

指令會建立 git ignored、權限 0600 的 `.env.workflow.local`，並把同一組 Token
安全寫入 Cloudflare。手動重跑使用 `pnpm workflow:run` 或
`pnpm workflow:audio`，不需自行組 Authorization header。

#### 3. 使用 Cloudflare Access（最安全）

1. 在 Cloudflare Dashboard 中設定 Access 規則
2. 只允許特定 IP 或電子郵件存取
3. 完全免費且易於設定

#### 4. 限制請求頻率

```typescript
// 使用 Durable Objects 或 KV 來限制請求頻率
const rateLimitKey = `rate-limit:${clientIP}`
const requestCount = await env.KV.get(rateLimitKey)

if (requestCount && parseInt(requestCount) > 10) {
  return new Response('Too Many Requests', { status: 429 })
}

await env.KV.put(rateLimitKey, String(parseInt(requestCount || '0') + 1), {
  expirationTtl: 3600 // 1 小時
})
```

#### 5. 監控異常流量

定期檢查 Worker 日誌：

```bash
pnpm logs:worker
```

注意以下異常：

- 大量來自同一 IP 的請求
- 非預期時間的請求（例如非 cron 觸發時間）
- 失敗率突然增加

### 🔐 環境變數安全最佳實踐

1. **永遠不要將含有金鑰的檔案提交到 Git**

   ```bash
   # .gitignore 中應包含：
   .env*
   .env.production
   .env.local
   ```

2. **使用 Cloudflare Secrets 而不是環境變數**

   ```bash
   # 使用 wrangler secret（加密儲存）
   pnpx wrangler secret put API_KEY

   # 而不是在 wrangler.toml 中明文設定
   ```

3. **定期更換金鑰**

   - 每 3-6 個月更換一次 API 金鑰
   - 如果懷疑洩露，立即更換

4. **使用最小權限原則**
   - OpenAI API Key 設定使用限制
   - 只給予必要的權限

### 🚨 如果 Worker URL 已經洩露

1. **立即更改 Worker 名稱**

   ```bash
   # 編輯 worker/wrangler.jsonc
   {
     "name": "new-worker-name-12345"  # 改成新名稱
   }

   # 重新部署
   pnpm run deploy:worker
   ```

2. **更新環境變數**

   ```bash
   pnpx wrangler secret put --cwd worker HACKER_NEWS_WORKER_URL
   # 輸入新的 Worker URL
   ```

3. **檢查使用情況**

   - 查看 Cloudflare Analytics
   - 檢查 API 使用量是否異常

4. **實施認證機制**（見上述建議）

---

## 📞 取得協助

如果遇到問題：

1. **檢查日誌**：

   ```bash
   pnpm logs:worker
   ```

2. **測試新聞來源**：

   ```bash
   pnpm test:sources
   ```

3. **重新部署**：

   ```bash
   pnpm run deploy:worker
   pnpm run deploy
   ```

4. **查看錯誤訊息**：
   - Cloudflare Dashboard → Workers → 你的 Worker → Logs
   - 瀏覽器開發者工具 → Console

---

**🎉 完成設定後，你的 Podcast 系統就可以正常運作了！**
