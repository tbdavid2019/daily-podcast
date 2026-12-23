import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULT_PLAN_B_CURATION_CAPS } from '../workflow/efficiency'
import {
  applySemanticTopicDiversity,
  buildFallbackSemanticAnnotations,
  curateStoriesWithSemanticLlm,
  orderStoriesForShowRhythm,
  parseSemanticCurationResponse,
} from '../workflow/semantic-curation'
import type { TopicArchiveIndex } from '../workflow/efficiency'
import type { LlmConfig } from '../workflow/llm'
import type { Story } from '../workflow/types'

const dummyLlmConfig: LlmConfig = {
  id: 'primary',
  apiKey: 'test-key',
  baseUrl: 'https://llm.example.com/v1',
  model: 'test-model',
  thinkingModel: 'test-model',
}

test('parseSemanticCurationResponse extracts JSON inside code fences and filters invalid entries', () => {
  const raw = `
Here is the classification:
\`\`\`json
{
  "items": [
    { "idx": 0, "cluster": "Anthropic Guardrails!!", "repeatType": "saturated_rehash", "novelty": 0.2 },
    { "idx": 1, "cluster": "nvidia-noca", "repeatType": "fresh", "novelty": 0.92 },
    { "idx": 99, "cluster": "out-of-bounds", "repeatType": "fresh", "novelty": 0.9 }
  ]
}
\`\`\`
`
  const parsed = parseSemanticCurationResponse(raw, 2)
  assert.equal(parsed.size, 2)
  assert.equal(parsed.get(0)?.cluster, 'anthropic-guardrails')
  assert.equal(parsed.get(0)?.repeatType, 'saturated_rehash')
  assert.equal(parsed.get(0)?.novelty, 0.2)
  assert.equal(parsed.get(1)?.cluster, 'nvidia-noca')
  assert.equal(parsed.get(1)?.novelty, 0.92)
})

test('parseSemanticCurationResponse recovers complete objects from truncated JSON', () => {
  const truncated = '{"items":[{"idx":0,"cluster":"zig-linker","repeatType":"fresh","novelty":0.9,"appeal":0.85},{"idx":1,"cluster":"sqlite-wal","repeatType":"fresh","novelty":0.8,"appeal":0.8},{"idx":2,"cluster":"cut-off'
  const parsed = parseSemanticCurationResponse(truncated, 3)
  assert.equal(parsed.size, 2)
  assert.equal(parsed.get(0)?.cluster, 'zig-linker')
  assert.equal(parsed.get(1)?.appeal, 0.8)
})

test('curateStoriesWithSemanticLlm suppresses multi-day saturated Claude flood even when titles share no keywords', async () => {
  const archive: TopicArchiveIndex = {
    version: 1,
    entries: [
      {
        date: '2026-12-22',
        episodeTitle: '2026-12-22 Anthropic 封鎖預訓練研發引爆開發者出走潮',
        topics: [
          { title: '告別 Anthropic：重度用戶撤出', keywords: ['Anthropic', 'Claude'], summary: 'Pretraining ban backlash' },
          { title: 'Opus 5.6 護欄升級', keywords: ['Opus', 'Claude'], summary: 'Guardrail changes' },
        ],
      },
      {
        date: '2026-12-20',
        episodeTitle: '2026-12-20 Anthropic封鎖預訓練研究引爆科學自由論戰',
        topics: [
          { title: '擴大 AI 研究安全護欄', keywords: ['Anthropic', 'Opus'], summary: 'Research safety guardrails' },
        ],
      },
    ],
  }

  // 7 stories about the same Claude/Anthropic saga (many without "Anthropic" or "Claude" in title) + 10 fresh stories
  const candidates: Story[] = [
    { id: 'c1', title: 'I can’t give you that tokenizer', source: 'hacker-news', decisionScore: 0.95 },
    { id: 'c2', title: 'Opus 5.6 safeguards stopped genealogy work', source: 'hacker-news', decisionScore: 0.94 },
    { id: 'c3', title: 'Ask HN: Where are people moving after Claude Code?', source: 'hacker-news', decisionScore: 0.93 },
    { id: 'c4', title: 'Canceled my Anthropic Max subscription', source: 'hacker-news', decisionScore: 0.92 },
    { id: 'c5', title: 'Defense access required for XSS audit', source: 'hacker-news', decisionScore: 0.91 },
    { id: 'c6', title: 'DeepSeek pricing pressures closed labs', source: 'hacker-news', decisionScore: 0.90 },
    { id: 'c7', title: 'Sonnet 5.6 hands-on review', source: 'hacker-news', decisionScore: 0.89 },
    { id: 'f1', title: 'Mistral Discovery for scientific simulation', source: 'hacker-news', decisionScore: 0.84 },
    { id: 'f2', title: 'Kimi K3.2 Flash million-context engine', source: 'hacker-news', decisionScore: 0.83 },
    { id: 'f3', title: 'Linux 7.2 io_uring zero-copy sockets', source: 'hacker-news', decisionScore: 0.82 },
    { id: 'f4', title: 'PostgreSQL 19 async I/O benchmarks', source: 'hacker-news', decisionScore: 0.81 },
    { id: 'f5', title: 'Show HN: Pure Zig WebGPU shader compiler', source: 'hacker-news', decisionScore: 0.80 },
    { id: 'f6', title: 'Critical OpenSSH timing side-channel patch', source: 'hacker-news', decisionScore: 0.79 },
    { id: 'f7', title: 'SQLite multi-writer WAL2 deep dive', source: 'hacker-news', decisionScore: 0.78 },
    { id: 'f8', title: 'RISC-V vector extension silicon tape-out', source: 'hacker-news', decisionScore: 0.77 },
    { id: 'f9', title: 'Reverse engineering Apple M5 neural fabric', source: 'hacker-news', decisionScore: 0.76 },
    { id: 'f10', title: 'WireGuard kernel routing table optimizations', source: 'hacker-news', decisionScore: 0.75 },
    { id: 'g1', title: 'NVIDIA/NOCA desktop agent sandbox', source: 'github-trending', decisionScore: 0.88 },
    { id: 'r1', title: 'Local quantized MoE benchmarks on 24GB VRAM', source: 'reddit', decisionScore: 0.82 },
    { id: 'p1', title: 'TraceLens distributed profiler', source: 'product-hunt', decisionScore: 0.75 },
    { id: 'd1', title: 'Zero-downtime pgvector reindexing guide', source: 'dev-to', decisionScore: 0.74 },
  ]

  const llmJson = JSON.stringify({
    items: candidates.map((story, idx) => {
      if (story.id?.startsWith('c')) {
        return {
          idx,
          cluster: 'anthropic-claude-guardrail-saga',
          repeatType: 'saturated_rehash',
          novelty: story.id === 'c7' ? 0.35 : 0.15,
        }
      }
      return {
        idx,
        cluster: `fresh-${story.id}`,
        repeatType: 'fresh',
        novelty: 0.88,
      }
    }),
  })

  const selected = await curateStoriesWithSemanticLlm(candidates, {
    topicArchive: archive,
    displayDate: '2026-12-23',
    targetLimits: DEFAULT_PLAN_B_CURATION_CAPS,
    minBudget: 11,
    maxBudget: 14,
    hnFloor: 8,
    hnTarget: 10,
    maxSecondaryStories: 4,
    runLlm: async (_op, kind, fn) => fn(dummyLlmConfig, kind === 'thinking' ? dummyLlmConfig.thinkingModel : dummyLlmConfig.model),
    streamCompletion: async () => ({ text: llmJson, usage: {} }),
  })

  const claudeCount = selected.filter(s => s.id?.startsWith('c')).length
  assert.ok(claudeCount <= 1, `Expected at most 1 story from saturated Claude cluster, got ${claudeCount}`)
  assert.ok(!selected[0].id?.startsWith('c'), `Expected fresh story to lead instead of ${selected[0].title}`)
  assert.equal(selected.filter(s => s.source === 'hacker-news').length, 10)
  assert.equal(selected.length, 14)
})

test('curateStoriesWithSemanticLlm caps fresh single-day cluster to max 2 stories and falls back cleanly on LLM error', async () => {
  const candidates: Story[] = [
    { id: 'a1', title: 'Chromium WebGPU Vulkan backend ships', source: 'hacker-news', decisionScore: 0.95 },
    { id: 'a2', title: 'Chromium WebGPU Vulkan benchmarks', source: 'hacker-news', decisionScore: 0.94 },
    { id: 'a3', title: 'Chromium WebGPU Vulkan migration notes', source: 'hacker-news', decisionScore: 0.93 },
    { id: 'a4', title: 'Chromium WebGPU Vulkan bug tracker post', source: 'hacker-news', decisionScore: 0.92 },
    { id: 'b0', title: 'PostgreSQL 19 async query planner internals', source: 'hacker-news', decisionScore: 0.80 },
    { id: 'b1', title: 'Linux 7.2 io_uring zero-copy network path', source: 'hacker-news', decisionScore: 0.79 },
    { id: 'b2', title: 'Zig 0.16 incremental linker redesign', source: 'hacker-news', decisionScore: 0.78 },
    { id: 'b3', title: 'SQLite multi-writer WAL2 architecture', source: 'hacker-news', decisionScore: 0.77 },
    { id: 'b4', title: 'OpenSSH post-quantum key exchange audit', source: 'hacker-news', decisionScore: 0.76 },
    { id: 'b5', title: 'RISC-V vector extension silicon tapeout', source: 'hacker-news', decisionScore: 0.75 },
    { id: 'b6', title: 'WebAssembly garbage collection benchmark suite', source: 'hacker-news', decisionScore: 0.74 },
    { id: 'b7', title: 'WireGuard dynamic peer roaming protocol', source: 'hacker-news', decisionScore: 0.73 },
  ]

  // Simulate LLM failure -> deterministic fallback clustering still caps same-topic cluster to 2
  const selected = await curateStoriesWithSemanticLlm(candidates, {
    displayDate: '2026-12-23',
    targetLimits: DEFAULT_PLAN_B_CURATION_CAPS,
    minBudget: 11,
    maxBudget: 14,
    hnFloor: 8,
    hnTarget: 10,
    maxSecondaryStories: 4,
    runLlm: async () => {
      throw new Error('LLM timeout')
    },
    streamCompletion: async () => {
      throw new Error('LLM timeout')
    },
  })

  const webgpuCount = selected.filter(s => s.id?.startsWith('a')).length
  assert.equal(webgpuCount, 2)
  assert.equal(selected.length, 10)
})

test('applySemanticTopicDiversity backfills exact deficit from overflow without discarding diversity caps', () => {
  const stories: Story[] = [
    { id: 's1', title: 'Repeated Drama 1', source: 'hacker-news', decisionScore: 0.95 },
    { id: 's2', title: 'Repeated Drama 2', source: 'hacker-news', decisionScore: 0.94 },
    { id: 's3', title: 'Repeated Drama 3', source: 'hacker-news', decisionScore: 0.93 },
    { id: 'f1', title: 'Fresh Story 1', source: 'hacker-news', decisionScore: 0.85 },
    { id: 'f2', title: 'Fresh Story 2', source: 'hacker-news', decisionScore: 0.84 },
    { id: 'f3', title: 'Fresh Story 3', source: 'hacker-news', decisionScore: 0.83 },
    { id: 'f4', title: 'Fresh Story 4', source: 'hacker-news', decisionScore: 0.82 },
    { id: 'f5', title: 'Fresh Story 5', source: 'hacker-news', decisionScore: 0.81 },
    { id: 'f6', title: 'Fresh Story 6', source: 'hacker-news', decisionScore: 0.80 },
    { id: 'f7', title: 'Fresh Story 7', source: 'hacker-news', decisionScore: 0.79 },
  ]
  const annotations = buildFallbackSemanticAnnotations(stories, [
    { date: '2026-12-22', episodeTitle: 'Repeated Drama', topics: [{ title: 'Repeated Drama' }] },
    { date: '2026-12-21', episodeTitle: 'Repeated Drama', topics: [{ title: 'Repeated Drama' }] },
  ])

  const selected = applySemanticTopicDiversity(stories, annotations, {
    targetLimits: DEFAULT_PLAN_B_CURATION_CAPS,
    minBudget: 8,
    maxBudget: 10,
    hnFloor: 8,
    hnTarget: 10,
  })

  // 7 fresh stories + 1 backfilled HN story to meet hnFloor=8 (without letting all 3 repeated dramas back in)
  assert.equal(selected.length, 8)
  assert.equal(selected.filter(s => s.id?.startsWith('s')).length, 1)
  assert.ok(selected[0].id?.startsWith('f'))
})

test('orderStoriesForShowRhythm prevents consecutive AI pileups at the end and closes with non-AI story', () => {
  const stories: Story[] = [
    { id: '1', title: 'Starship Caught', source: 'hacker-news', decisionScore: 0.9 },
    { id: '2', title: 'Bosch heat pump APIs', source: 'hacker-news', decisionScore: 0.85 },
    { id: '3', title: 'Linux on Apple Silicon M1-M6', source: 'hacker-news', decisionScore: 0.82 },
    { id: '4', title: 'Ask HN: Best book you read in 2026?', source: 'hacker-news', decisionScore: 0.78 },
    { id: '5', title: 'Kimi K3.2 Flash LLM benchmarks', source: 'hacker-news', decisionScore: 0.76 },
    { id: '6', title: 'Mistral Discovery AI models', source: 'hacker-news', decisionScore: 0.75 },
    { id: '7', title: 'OpenRouter Verified ZDR for LLM APIs', source: 'hacker-news', decisionScore: 0.74 },
    { id: '8', title: 'Gemini Neon agentic post-training', source: 'hacker-news', decisionScore: 0.73 },
  ]

  const ordered = orderStoriesForShowRhythm(stories)
  assert.equal(ordered.length, stories.length)
  assert.equal(ordered[0].id, '1')
  assert.equal(ordered[ordered.length - 1].id, '4')
  // Never 3 consecutive AI stories anywhere in the lineup
  for (let i = 0; i <= ordered.length - 3; i++) {
    const windowIsAllAi = [ordered[i], ordered[i + 1], ordered[i + 2]]
      .every(s => /\b(?:llm|ai|openrouter|gemini)\b/i.test(s.title || ''))
    assert.equal(windowIsAllAi, false, `Found 3 consecutive AI stories starting at index ${i}`)
  }
})
