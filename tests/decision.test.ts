import assert from 'node:assert/strict'
import test from 'node:test'
import {
  callSingleTier,
  chunkArray,
  curateStoriesWithDecision,
  DEFAULT_DECISION_TIMEOUT_MS,
  DEFAULT_GEMINI_DECISION_MODEL,
  DEFAULT_GEMINI_DECISION_URL,
  isObituaryOrMemorial,
  normalizeSystemOneEndpoint,
  parseDecisionTimeoutMs,
  resolveDecisionTiers,
  scoreStoriesWithDecision,
} from '../workflow/decision'
import type { Story } from '../workflow/types'

test('normalizeSystemOneEndpoint handles varied URL forms', () => {
  assert.equal(
    normalizeSystemOneEndpoint('https://clef.create360.ai/v1/systemone'),
    'https://clef.create360.ai/v1/systemone',
  )
  assert.equal(
    normalizeSystemOneEndpoint('https://clef.create360.ai/v1/'),
    'https://clef.create360.ai/v1/systemone',
  )
  assert.equal(
    normalizeSystemOneEndpoint('https://clef.create360.ai'),
    'https://clef.create360.ai/v1/systemone',
  )
})

test('parseDecisionTimeoutMs honors 50-second default and custom values', () => {
  assert.equal(parseDecisionTimeoutMs(undefined), 50_000)
  assert.equal(parseDecisionTimeoutMs(''), 50_000)
  assert.equal(parseDecisionTimeoutMs('60000'), 60_000)
  assert.equal(parseDecisionTimeoutMs('invalid'), 50_000)
})

test('resolveDecisionTiers configures Gemini Decisions, Jev cloud, and Clef tiers in order', () => {
  // Scenario 1: No Gemini key, No JEV_API_KEY -> only Clef primary and backup
  const tiersWithoutKeys = resolveDecisionTiers({
    CLEF_BASE_URL: 'https://clef.create360.ai/v1',
    CLEF_FALLBACK_BASE_URL: 'https://clef.aiurl.tw/v1',
  })
  assert.equal(tiersWithoutKeys.length, 2)
  assert.equal(tiersWithoutKeys[0].name, 'clef-primary')
  assert.equal(tiersWithoutKeys[0].url, 'https://clef.create360.ai/v1/systemone')
  assert.equal(tiersWithoutKeys[0].timeoutMs, DEFAULT_DECISION_TIMEOUT_MS)
  assert.equal(tiersWithoutKeys[1].name, 'clef-backup')
  assert.equal(tiersWithoutKeys[1].url, 'https://clef.aiurl.tw/v1/systemone')
  assert.equal(tiersWithoutKeys[1].timeoutMs, DEFAULT_DECISION_TIMEOUT_MS)

  // Scenario 2: With Gemini key and JEV_API_KEY -> Gemini Decisions is Tier 0, Jev is Tier 1, then Clef
  const tiersWithGeminiAndJev = resolveDecisionTiers({
    GEMINI_DECISION_API_KEY: 'test-gemini-key',
    CLEF_BASE_URL: 'https://clef.create360.ai/v1',
    CLEF_FALLBACK_BASE_URL: 'https://clef.aiurl.tw/v1',
    CLEF_TIMEOUT_MS: '50000',
    JEV_ENABLED: 'true',
    JEV_BASE_URL: 'https://api.typesafe.ai/v1',
    JEV_API_KEY: 'test-jev-key-123',
    JEV_MODEL: 'jev-latest',
  })
  assert.equal(tiersWithGeminiAndJev.length, 4)
  assert.equal(tiersWithGeminiAndJev[0].name, 'gemini-decisions')
  assert.equal(tiersWithGeminiAndJev[0].url, DEFAULT_GEMINI_DECISION_URL)
  assert.equal(tiersWithGeminiAndJev[0].model, DEFAULT_GEMINI_DECISION_MODEL)
  assert.equal(tiersWithGeminiAndJev[0].apiKey, 'test-gemini-key')
  assert.equal(tiersWithGeminiAndJev[0].authHeaderType, 'goog-api-key')
  assert.equal(tiersWithGeminiAndJev[0].payloadFormat, 'decisions-api')
  assert.equal(tiersWithGeminiAndJev[1].name, 'jev-cloud')
  assert.equal(tiersWithGeminiAndJev[1].url, 'https://api.typesafe.ai/v1/systemone')
  assert.equal(tiersWithGeminiAndJev[1].apiKey, 'test-jev-key-123')
  assert.equal(tiersWithGeminiAndJev[1].model, 'jev-latest')
  assert.equal(tiersWithGeminiAndJev[2].name, 'clef-primary')
  assert.equal(tiersWithGeminiAndJev[3].name, 'clef-backup')

  // Scenario 3: Inherits from GEMINI_TTS_API_SECRET when GEMINI_DECISION_API_KEY is not set
  const tiersFromTtsKey = resolveDecisionTiers({
    GEMINI_TTS_API_SECRET: 'test-tts-secret',
    JEV_API_KEY: 'test-jev-key',
  })
  assert.equal(tiersFromTtsKey[0].name, 'gemini-decisions')
  assert.equal(tiersFromTtsKey[0].apiKey, 'test-tts-secret')
  assert.equal(tiersFromTtsKey[1].name, 'jev-cloud')

  // Scenario 4: GEMINI_DECISION_ENABLED=false disables Gemini Decisions tier
  const tiersWithGeminiDisabled = resolveDecisionTiers({
    GEMINI_DECISION_ENABLED: 'false',
    GEMINI_DECISION_API_KEY: 'test-gemini-key',
    JEV_API_KEY: 'test-jev-key',
  })
  assert.equal(tiersWithGeminiDisabled[0].name, 'jev-cloud')
  assert.equal(tiersWithGeminiDisabled.some(t => t.name === 'gemini-decisions'), false)
})

test('callSingleTier formats decisions-api payload with input and x-goog-api-key', async () => {
  const originalFetch = globalThis.fetch
  let capturedUrl = ''
  let capturedHeaders: HeadersInit | undefined
  let capturedBody: any

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input)
    capturedHeaders = init?.headers
    capturedBody = JSON.parse(init?.body as string)

    return new Response(JSON.stringify({
      answers: {
        q1: { type: 'noul', noul: 0.95, confidence: 0.95 },
      },
      usage: {
        total_input_tokens: 150,
        total_output_tokens: 0,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const tier = {
      name: 'gemini-decisions',
      url: DEFAULT_GEMINI_DECISION_URL,
      model: DEFAULT_GEMINI_DECISION_MODEL,
      apiKey: 'test-gemini-key',
      authHeaderType: 'goog-api-key' as const,
      payloadFormat: 'decisions-api' as const,
      timeoutMs: 5000,
    }

    const response = await callSingleTier(tier, {
      model: 'unused',
      state: [{ id: '1', title: 'Story 1' }],
      questions: {
        q1: { type: 'noul', instructions: 'Is this tech news?' },
      },
    })

    assert.equal(capturedUrl, DEFAULT_GEMINI_DECISION_URL)
    assert.equal((capturedHeaders as Record<string, string>)['x-goog-api-key'], 'test-gemini-key')
    assert.equal(capturedBody.model, 'gemini-decision-1')
    assert.equal(typeof capturedBody.input, 'string')
    assert.equal(capturedBody.state, undefined)
    assert.equal(response.answers.q1.noul, 0.95)
    assert.equal(response.usage?.input_tokens, 150)
    assert.equal(response.usage?.output_tokens, 0)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('chunkArray partitions items into conservative batches', () => {
  const items = Array.from({ length: 25 }, (_, i) => i)
  const chunks = chunkArray(items, 12)
  assert.equal(chunks.length, 3)
  assert.equal(chunks[0].length, 12)
  assert.equal(chunks[1].length, 12)
  assert.equal(chunks[2].length, 1)
})

test('curateStoriesWithDecision respects CLEF_ENABLED=false while enforcing quota caps', async () => {
  const stories: Story[] = [
    { id: '1', title: 'Story 1', source: 'hacker-news' },
    { id: '2', title: 'Story 2', source: 'reddit' },
  ]
  const result = await curateStoriesWithDecision(stories, { CLEF_ENABLED: 'false' })
  assert.equal(result.length, 2)
  assert.equal(result[0].id, '1')
  assert.equal(result[1].id, '2')

  const manyStories: Story[] = Array.from({ length: 30 }, (_, idx) => ({
    id: `hn-${idx}`,
    title: `Story ${idx}`,
    source: 'hacker-news' as const,
  }))
  const capped = await curateStoriesWithDecision(manyStories, { CLEF_ENABLED: 'false' }, {
    maxBudget: 12,
    targetLimits: { 'hacker-news': 10 },
  })
  assert.equal(capped.length, 10)
})

test('curateStoriesWithDecision filters and ranks with mock decision endpoint', async () => {
  const mockStories: Story[] = [
    { id: 's1', title: 'Obituary for someone', source: 'hacker-news' },
    { id: 's2', title: 'SQLite in Browser WASM', source: 'hacker-news' },
    { id: 's3', title: 'Political debate', source: 'reddit' },
    { id: 's4', title: 'LocalLLaMA fine tuning', source: 'reddit' },
    { id: 's5', title: 'VLLM high throughput', source: 'github-trending' },
    { id: 's6', title: 'Ask HN: Who is hiring?', source: 'hacker-news' },
  ]

  // Intercept fetch locally for this test
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string)
    const questions = body.questions as Record<string, { type: string, instructions: string }>
    const answers: Record<string, { type: 'noul', noul: number }> = {}

    for (const qKey of Object.keys(questions)) {
      if (qKey.includes('s2') || qKey.includes('s4') || qKey.includes('s5')) {
        answers[qKey] = { type: 'noul', noul: 0.85 }
      }
      else {
        answers[qKey] = { type: 'noul', noul: 0.1 }
      }
    }

    return new Response(JSON.stringify({
      model: 'clef-flash',
      answers,
      usage: { input_tokens: 500, output_tokens: 0 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const result = await curateStoriesWithDecision(mockStories, {
      CLEF_ENABLED: 'true',
      CLEF_BASE_URL: 'https://clef.create360.ai/v1',
    }, {
      batchSize: 10,
      minScoreThreshold: 0.45,
    })

    // Should rank s2, s4, s5 highest, but keep safety floor of at least 5
    assert.equal(result.length, 5)
    assert.equal(result[0].decisionScore, 0.85)
    assert.equal(result[1].decisionScore, 0.85)
    assert.equal(result[2].decisionScore, 0.85)
    assert.ok(['s2', 's4', 's5'].includes(result[0].id!))
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision gracefully falls back when all tiers fail', async () => {
  const mockStories: Story[] = [
    { id: 's1', title: 'Story 1', source: 'hacker-news' },
    { id: 's2', title: 'Story 2', source: 'reddit' },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('Connection refused')
  }

  try {
    const result = await curateStoriesWithDecision(mockStories, {
      CLEF_ENABLED: 'true',
    }, {
      timeoutMs: 1000,
    })

    assert.equal(result.length, 2)
    assert.equal(result[0].decisionScore, 0.45) // conservative fallback below live threshold
    assert.equal(result[1].decisionScore, 0.45)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision enforces Plan B per-source caps and overall budget', async () => {
  const mockStories: Story[] = [
    // 4 HN stories (all high score)
    { id: 'hn-1', title: 'HN Top 1', source: 'hacker-news' },
    { id: 'hn-2', title: 'HN Top 2', source: 'hacker-news' },
    { id: 'hn-3', title: 'HN Top 3', source: 'hacker-news' },
    { id: 'hn-4', title: 'HN Top 4', source: 'hacker-news' },
    // 2 Dev.to stories (high score)
    { id: 'dev-1', title: 'Dev.to Gem 1', source: 'dev-to' },
    { id: 'dev-2', title: 'Dev.to Gem 2', source: 'dev-to' },
    // 2 Reddit stories (moderate score)
    { id: 'red-1', title: 'Reddit Good', source: 'reddit' },
    { id: 'red-2', title: 'Reddit Low', source: 'reddit' },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string)
    const questions = body.questions as Record<string, { type: string, instructions: string }>
    const answers: Record<string, { type: 'noul', noul: number }> = {}

    for (const qKey of Object.keys(questions)) {
      if (qKey.includes('hn-1')) answers[qKey] = { type: 'noul', noul: 0.95 }
      else if (qKey.includes('hn-2')) answers[qKey] = { type: 'noul', noul: 0.90 }
      else if (qKey.includes('hn-3')) answers[qKey] = { type: 'noul', noul: 0.85 }
      else if (qKey.includes('hn-4')) answers[qKey] = { type: 'noul', noul: 0.80 }
      else if (qKey.includes('dev-1')) answers[qKey] = { type: 'noul', noul: 0.92 }
      else if (qKey.includes('dev-2')) answers[qKey] = { type: 'noul', noul: 0.88 }
      else if (qKey.includes('red-1')) answers[qKey] = { type: 'noul', noul: 0.70 }
      else answers[qKey] = { type: 'noul', noul: 0.30 } // red-2 filtered
    }

    return new Response(JSON.stringify({
      model: 'clef-flash',
      answers,
      usage: { input_tokens: 600, output_tokens: 0 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const targetLimits = {
      'hacker-news': 2, // cap HN to at most 2 stories
      'dev-to': 2,
      'reddit': 2,
    }
    const result = await curateStoriesWithDecision(mockStories, {
      CLEF_ENABLED: 'true',
    }, {
      targetLimits,
      targetBudget: 4, // podcast budget is 4
      minScoreThreshold: 0.45,
    })

    // Despite 4 HN stories scoring high, HN cap of 2 is respected
    const hnCount = result.filter(s => s.source === 'hacker-news').length
    const devCount = result.filter(s => s.source === 'dev-to').length
    assert.equal(hnCount, 2)
    assert.equal(devCount, 2)
    assert.equal(result.length, 4)
    // Ordered by score descending
    assert.equal(result[0].id, 'hn-1') // 0.95
    assert.equal(result[1].id, 'dev-1') // 0.92
    assert.equal(result[2].id, 'hn-2') // 0.90
    assert.equal(result[3].id, 'dev-2') // 0.88
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision dynamically floats within minBudget and maxBudget based on score', async () => {
  const candidates: Story[] = Array.from({ length: 12 }, (_, i) => ({
    id: `item-${i + 1}`,
    title: `Story ${i + 1}`,
    source: (i % 2 === 0 ? 'hacker-news' : 'reddit') as Story['source'],
  }))

  const originalFetch = globalThis.fetch

  try {
    // Scenario A: Exactly 7 stories score >= 0.50 (between min 6 and max 9) -> selects exactly 7 stories!
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string)
      const questions = body.questions as Record<string, { type: string, instructions: string }>
      const answers: Record<string, { type: 'noul', noul: number }> = {}

      for (const qKey of Object.keys(questions)) {
        const match = qKey.match(/item-(\d+)/)
        const num = match ? Number.parseInt(match[1], 10) : 99
        answers[qKey] = { type: 'noul', noul: num <= 7 ? 0.70 : 0.20 }
      }

      return new Response(JSON.stringify({
        model: 'clef-flash',
        answers,
        usage: { input_tokens: 500, output_tokens: 0 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }

    const resA = await curateStoriesWithDecision(candidates, { CLEF_ENABLED: 'true' }, {
      minBudget: 6,
      maxBudget: 9,
      minScoreThreshold: 0.50,
    })
    assert.equal(resA.length, 7)

    // Scenario B: Only 4 stories score >= 0.50 -> backfills 2 to meet minBudget of 6!
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string)
      const questions = body.questions as Record<string, { type: string, instructions: string }>
      const answers: Record<string, { type: 'noul', noul: number }> = {}

      for (const qKey of Object.keys(questions)) {
        const match = qKey.match(/item-(\d+)/)
        const num = match ? Number.parseInt(match[1], 10) : 99
        answers[qKey] = { type: 'noul', noul: num <= 4 ? 0.80 : 0.30 }
      }

      return new Response(JSON.stringify({
        model: 'clef-flash',
        answers,
        usage: { input_tokens: 500, output_tokens: 0 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }

    const resB = await curateStoriesWithDecision(candidates, { CLEF_ENABLED: 'true' }, {
      minBudget: 6,
      maxBudget: 9,
      minScoreThreshold: 0.50,
    })
    assert.equal(resB.length, 6)

    // Scenario C: All 12 stories score >= 0.50 -> capped at maxBudget of 9!
    globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string)
      const questions = body.questions as Record<string, { type: string, instructions: string }>
      const answers: Record<string, { type: 'noul', noul: number }> = {}

      for (const qKey of Object.keys(questions)) {
        answers[qKey] = { type: 'noul', noul: 0.85 }
      }

      return new Response(JSON.stringify({
        model: 'clef-flash',
        answers,
        usage: { input_tokens: 500, output_tokens: 0 },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }

    const resC = await curateStoriesWithDecision(candidates, { CLEF_ENABLED: 'true' }, {
      minBudget: 6,
      maxBudget: 9,
      minScoreThreshold: 0.50,
    })
    assert.equal(resC.length, 9)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision preserves source caps during minimum backfill', async () => {
  const mockStories: Story[] = [
    // 6 HN stories (all high score > 0.50)
    { id: 'hn-1', title: 'HN 1', source: 'hacker-news' },
    { id: 'hn-2', title: 'HN 2', source: 'hacker-news' },
    { id: 'hn-3', title: 'HN 3', source: 'hacker-news' },
    { id: 'hn-4', title: 'HN 4', source: 'hacker-news' },
    { id: 'hn-5', title: 'HN 5', source: 'hacker-news' },
    { id: 'hn-6', title: 'HN 6', source: 'hacker-news' },
    // 3 Reddit stories (scores below threshold < 0.50)
    { id: 'red-1', title: 'Reddit 1', source: 'reddit' },
    { id: 'red-2', title: 'Reddit 2', source: 'reddit' },
    { id: 'red-3', title: 'Reddit 3', source: 'reddit' },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string)
    const questions = body.questions as Record<string, { type: string, instructions: string }>
    const answers: Record<string, { type: 'noul', noul: number }> = {}

    for (const qKey of Object.keys(questions)) {
      if (qKey.includes('hn-1')) answers[qKey] = { type: 'noul', noul: 0.95 }
      else if (qKey.includes('hn-2')) answers[qKey] = { type: 'noul', noul: 0.90 }
      else if (qKey.includes('hn-3')) answers[qKey] = { type: 'noul', noul: 0.85 }
      else if (qKey.includes('hn-4')) answers[qKey] = { type: 'noul', noul: 0.80 }
      else if (qKey.includes('hn-5')) answers[qKey] = { type: 'noul', noul: 0.75 }
      else if (qKey.includes('hn-6')) answers[qKey] = { type: 'noul', noul: 0.70 }
      else if (qKey.includes('red-1')) answers[qKey] = { type: 'noul', noul: 0.42 }
      else if (qKey.includes('red-2')) answers[qKey] = { type: 'noul', noul: 0.38 }
      else answers[qKey] = { type: 'noul', noul: 0.30 }
    }

    return new Response(JSON.stringify({
      model: 'clef-flash',
      answers,
      usage: { input_tokens: 600, output_tokens: 0 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const targetLimits = {
      'hacker-news': 4, // cap HN at 4
      'reddit': 3,
    }

    const result = await curateStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' }, {
      targetLimits,
      minBudget: 6, // requires 6
      maxBudget: 9,
      minScoreThreshold: 0.50,
    })

    // Total must be 6 (minBudget reached)
    assert.equal(result.length, 6)
    // HN must NOT exceed its cap of 4, even though 6 HN stories scored > 0.70
    const hnCount = result.filter(s => s.source === 'hacker-news').length
    const redCount = result.filter(s => s.source === 'reddit').length
    assert.equal(hnCount, 4)
    assert.equal(redCount, 2)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('isObituaryOrMemorial accurately detects death notices and obituaries', () => {
  assert.equal(isObituaryOrMemorial('Margaret Hamilton has died'), true)
  assert.equal(isObituaryOrMemorial('Niklaus Wirth passed away at 89'), true)
  assert.equal(isObituaryOrMemorial('軟體工程之母 Margaret Hamilton 辭世'), true)
  assert.equal(isObituaryOrMemorial('開源社群哀悼：資深開發者逝世，享年 62 歲'), true)
  assert.equal(isObituaryOrMemorial('Show HN: In Memoriam - A tribute site'), true)
  assert.equal(isObituaryOrMemorial('Show HN: Building a high-throughput queue in Rust'), false)
  assert.equal(isObituaryOrMemorial('PostgreSQL 17 Released with Performance Improvements'), false)
  assert.equal(isObituaryOrMemorial(''), false)
  assert.equal(isObituaryOrMemorial(undefined), false)
})

test('curateStoriesWithDecision automatically filters out obituaries before curation', async () => {
  const stories: Story[] = [
    { id: 'hn-1', title: 'Margaret Hamilton has died', source: 'hacker-news' },
    { id: 'hn-2', title: 'Linux Kernel 6.12 Features', source: 'hacker-news' },
    { id: 'hn-3', title: 'SQLite in the Browser with WASM', source: 'hacker-news' },
    { id: 'hn-4', title: 'Docker Agent Framework Announced', source: 'hacker-news' },
    { id: 'hn-5', title: 'Postgres Vector Search Optimizations', source: 'hacker-news' },
    { id: 'hn-6', title: 'Building Reliable Distributed Systems', source: 'hacker-news' },
    { id: 'hn-7', title: 'AI Engineering Patterns in 2026', source: 'hacker-news' },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    model: 'clef-flash',
    answers: {
      fit_0_0_hn_2: { type: 'noul', noul: 0.9 },
      fit_0_1_hn_3: { type: 'noul', noul: 0.9 },
      fit_0_2_hn_4: { type: 'noul', noul: 0.9 },
      fit_0_3_hn_5: { type: 'noul', noul: 0.9 },
      fit_0_4_hn_6: { type: 'noul', noul: 0.9 },
      fit_0_5_hn_7: { type: 'noul', noul: 0.9 },
    },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })

  try {
    const result = await curateStoriesWithDecision(stories, { CLEF_ENABLED: 'true' }, {
      minBudget: 6,
      maxBudget: 9,
    })

    assert.equal(result.some(s => s.id === 'hn-1'), false)
    assert.equal(result.length, 6)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision enforces Two-Tier HN primary track floor and caps secondary sources', async () => {
  // 12 HN stories and 8 secondary stories (Reddit, Dev.to, GitHub)
  const mockStories: Story[] = [
    ...Array.from({ length: 12 }, (_, i) => ({
      id: `hn-${i + 1}`,
      title: `HN Technical Article ${i + 1}`,
      source: 'hacker-news' as const,
    })),
    { id: 'red-1', title: 'Reddit AI Discussion 1', source: 'reddit' as const },
    { id: 'red-2', title: 'Reddit AI Discussion 2', source: 'reddit' as const },
    { id: 'red-3', title: 'Reddit AI Discussion 3', source: 'reddit' as const },
    { id: 'dev-1', title: 'Dev.to Architecture Guide 1', source: 'dev-to' as const },
    { id: 'dev-2', title: 'Dev.to Architecture Guide 2', source: 'dev-to' as const },
    { id: 'gh-1', title: 'GitHub Cool Repo 1 (1000 ⭐)', source: 'github-trending' as const },
    { id: 'gh-2', title: 'GitHub Cool Repo 2 (2000 ⭐)', source: 'github-trending' as const },
    { id: 'ph-1', title: 'Product Hunt Launch 1', source: 'product-hunt' as const },
  ]

  const originalFetch = globalThis.fetch
  // Mock decision endpoint: all stories score high (0.80+)
  globalThis.fetch = async () => new Response(JSON.stringify({
    model: 'clef-flash',
    answers: Object.fromEntries(
      mockStories.map((s, idx) => [`fit_0_${idx}_${s.id}`, { type: 'noul', noul: 0.85 - idx * 0.01 }]),
    ),
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })

  try {
    const targetLimits = {
      'hacker-news': 8,
      'reddit': 2,
      'github-trending': 1,
      'product-hunt': 1,
      'dev-to': 1,
    }

    const result = await curateStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' }, {
      targetLimits,
      minBudget: 9,
      maxBudget: 12,
      hnFloor: 6,
      hnTarget: 7,
      maxSecondaryStories: 4,
    })

    const hnStories = result.filter(s => s.source === 'hacker-news')
    const secondaryStories = result.filter(s => s.source !== 'hacker-news')

    // HN must have at least 7 stories (up to target limit 8)
    assert.ok(hnStories.length >= 7 && hnStories.length <= 8)
    // Secondary sources must not exceed maxSecondaryStories (4)
    assert.ok(secondaryStories.length <= 4)
    // Dev.to and GitHub must not exceed their individual cap of 1
    assert.ok(result.filter(s => s.source === 'dev-to').length <= 1)
    assert.ok(result.filter(s => s.source === 'github-trending').length <= 1)
    // Reddit must not exceed 2
    assert.ok(result.filter(s => s.source === 'reddit').length <= 2)
    // Total should be between 9 and 12
    assert.ok(result.length >= 9 && result.length <= 12)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision enforces Plan A defaults (10 HN stories, 2 secondary, 12 total)', async () => {
  // 15 HN stories and 6 secondary stories
  const mockStories: Story[] = [
    ...Array.from({ length: 15 }, (_, i) => ({
      id: `hn-${i + 1}`,
      title: `HN Technical Article ${i + 1}`,
      source: 'hacker-news' as const,
    })),
    { id: 'red-1', title: 'Reddit AI Discussion 1', source: 'reddit' as const },
    { id: 'dev-1', title: 'Dev.to Architecture Guide 1', source: 'dev-to' as const },
    { id: 'gh-1', title: 'GitHub Cool Repo 1 (1000 ⭐)', source: 'github-trending' as const },
    { id: 'ph-1', title: 'Product Hunt Launch 1', source: 'product-hunt' as const },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    model: 'clef-flash',
    answers: Object.fromEntries(
      mockStories.map((s, idx) => [`fit_0_${idx}_${s.id}`, { type: 'noul', noul: 0.90 - idx * 0.01 }]),
    ),
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })

  try {
    const targetLimits = {
      'hacker-news': 10,
      'reddit': 1,
      'github-trending': 1,
      'product-hunt': 1,
      'dev-to': 1,
    }

    const result = await curateStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' }, {
      targetLimits,
      minBudget: 10,
      maxBudget: 12,
      hnFloor: 8,
      hnTarget: 10,
      maxSecondaryStories: 2,
    })

    const hnStories = result.filter(s => s.source === 'hacker-news')
    const secondaryStories = result.filter(s => s.source !== 'hacker-news')

    // HN must have exactly 10 stories
    assert.equal(hnStories.length, 10)
    // Secondary sources must have at most 2
    assert.ok(secondaryStories.length <= 2)
    // Total must be 12
    assert.equal(result.length, 12)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision enforces Plan B defaults (10 HN stories, 4 secondary, 14 total)', async () => {
  // 15 HN stories and 6 secondary stories
  const mockStories: Story[] = [
    ...Array.from({ length: 15 }, (_, i) => ({
      id: `hn-${i + 1}`,
      title: `HN Technical Article ${i + 1}`,
      source: 'hacker-news' as const,
    })),
    { id: 'red-1', title: 'Reddit AI Discussion 1', source: 'reddit' as const },
    { id: 'red-2', title: 'Reddit AI Discussion 2', source: 'reddit' as const },
    { id: 'dev-1', title: 'Dev.to Architecture Guide 1', source: 'dev-to' as const },
    { id: 'gh-1', title: 'GitHub Cool Repo 1 (1000 ⭐)', source: 'github-trending' as const },
    { id: 'ph-1', title: 'Product Hunt Launch 1', source: 'product-hunt' as const },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    model: 'clef-flash',
    answers: Object.fromEntries(
      mockStories.map((s, idx) => [`fit_0_${idx}_${s.id}`, { type: 'noul', noul: 0.90 - idx * 0.01 }]),
    ),
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })

  try {
    const targetLimits = {
      'hacker-news': 10,
      'reddit': 2,
      'github-trending': 1,
      'product-hunt': 1,
      'dev-to': 1,
    }

    const result = await curateStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' }, {
      targetLimits,
      minBudget: 11,
      maxBudget: 14,
      hnFloor: 8,
      hnTarget: 10,
      maxSecondaryStories: 4,
    })

    const hnStories = result.filter(s => s.source === 'hacker-news')
    const secondaryStories = result.filter(s => s.source !== 'hacker-news')

    // HN must have exactly 10 stories
    assert.equal(hnStories.length, 10)
    // Secondary sources must have at most 4
    assert.equal(secondaryStories.length, 4)
    // Total must be 14
    assert.equal(result.length, 14)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision strictly bounds secondary stories to maxSecondary and source caps even when HN candidates are few', async () => {
  // Only 2 HN stories available, but 10 secondary stories
  const mockStories: Story[] = [
    { id: 'hn-1', title: 'HN Tech 1', source: 'hacker-news' as const },
    { id: 'hn-2', title: 'HN Tech 2', source: 'hacker-news' as const },
    { id: 'red-1', title: 'Reddit Discussion 1', source: 'reddit' as const },
    { id: 'red-2', title: 'Reddit Discussion 2', source: 'reddit' as const },
    { id: 'red-3', title: 'Reddit Discussion 3', source: 'reddit' as const },
    { id: 'gh-1', title: 'GitHub Repo 1', source: 'github-trending' as const },
    { id: 'gh-2', title: 'GitHub Repo 2', source: 'github-trending' as const },
    { id: 'gh-3', title: 'GitHub Repo 3', source: 'github-trending' as const },
    { id: 'dev-1', title: 'Dev.to Article 1', source: 'dev-to' as const },
    { id: 'dev-2', title: 'Dev.to Article 2', source: 'dev-to' as const },
    { id: 'ph-1', title: 'Product Hunt 1', source: 'product-hunt' as const },
    { id: 'ph-2', title: 'Product Hunt 2', source: 'product-hunt' as const },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({
    model: 'clef-flash',
    answers: Object.fromEntries(
      mockStories.map((s, idx) => [`fit_0_${idx}_${s.id}`, { type: 'noul', noul: 0.95 - idx * 0.01 }]),
    ),
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })

  try {
    const targetLimits = {
      'hacker-news': 10,
      'reddit': 2,
      'github-trending': 1,
      'product-hunt': 1,
      'dev-to': 1,
    }

    const result = await curateStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' }, {
      targetLimits,
      minBudget: 11,
      maxBudget: 14,
      hnFloor: 8,
      hnTarget: 10,
      maxSecondaryStories: 4,
    })

    const hnStories = result.filter(s => s.source === 'hacker-news')
    const secondaryStories = result.filter(s => s.source !== 'hacker-news')

    // HN has all available (2)
    assert.equal(hnStories.length, 2)
    // Secondary sources MUST NOT exceed maxSecondaryStories (4)
    assert.ok(secondaryStories.length <= 4, `Secondary stories count (${secondaryStories.length}) should not exceed 4`)
    // Individual caps must not be breached
    assert.ok(result.filter(s => s.source === 'github-trending').length <= 1)
    assert.ok(result.filter(s => s.source === 'dev-to').length <= 1)
    assert.ok(result.filter(s => s.source === 'product-hunt').length <= 1)
    assert.ok(result.filter(s => s.source === 'reddit').length <= 2)
    // Total should be 2 HN + 4 secondary = 6 stories, NOT 11 secondary stories
    assert.equal(result.length, 6)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision includes points, comments, and description in state and instructions', async () => {
  const mockStories: Story[] = [
    {
      id: 'hn-top',
      title: 'Exciting AI Breakthrough',
      source: 'hacker-news',
      score: 520,
      comments: 230,
      description: 'Researchers release a new open-source weights model.',
    },
  ]

  let capturedBody: any = null
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    capturedBody = JSON.parse(init?.body as string)
    return new Response(JSON.stringify({
      model: 'clef-flash',
      answers: {
        [Object.keys(capturedBody.questions)[0]]: { type: 'noul', noul: 0.95 },
      },
      usage: { input_tokens: 100, output_tokens: 0 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const result = await curateStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' })
    assert.equal(result.length, 1)
    assert.ok(capturedBody)
    const stateItem = capturedBody.state[0]
    assert.equal(stateItem.points, 520)
    assert.equal(stateItem.comments, 230)
    assert.equal(stateItem.description, 'Researchers release a new open-source weights model.')

    const qKey = Object.keys(capturedBody.questions)[0]
    const instructions = capturedBody.questions[qKey].instructions
    assert.ok(instructions.includes('520 points'))
    assert.ok(instructions.includes('230 comments'))
    assert.ok(instructions.includes('[hacker-news]'))
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision maps stars for github-trending and sanitizes NaN scores', async () => {
  const mockStories: Story[] = [
    {
      id: 'gh-trending',
      title: 'Awesome Rust Tool',
      source: 'github-trending',
      stars: 1200,
    },
  ]

  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string)
    assert.equal(body.state[0].points, 1200)
    assert.ok(body.questions[Object.keys(body.questions)[0]].instructions.includes('1200 points'))

    return new Response(JSON.stringify({
      model: 'clef-flash',
      answers: {
        // Return NaN to verify defensive fallback to 0.5
        [Object.keys(body.questions)[0]]: { type: 'noul', noul: Number.NaN },
      },
      usage: { input_tokens: 100, output_tokens: 0 },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const result = await curateStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' })
    assert.equal(result.length, 1)
    assert.equal(result[0].decisionScore, 0.5) // Sanitized from NaN
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('curateStoriesWithDecision remembers tripped failing tiers within the same curation run', async () => {
  const mockStories: Story[] = Array.from({ length: 4 }, (_, idx) => ({
    id: `s-${idx}`,
    title: `Story ${idx}`,
    source: 'hacker-news' as const,
  }))
  const requestedUrls: string[] = []
  const originalFetch = globalThis.fetch

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    requestedUrls.push(url)
    if (url.includes('clef.create360.ai')) {
      return new Response('Upstream down', { status: 503 })
    }
    const body = JSON.parse(init?.body as string)
    const answers: Record<string, { type: 'noul', noul: number }> = {}
    for (const qKey of Object.keys(body.questions)) {
      answers[qKey] = { type: 'noul', noul: 0.85 }
    }
    return new Response(JSON.stringify({ model: 'clef-flash', answers }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  try {
    const result = await curateStoriesWithDecision(mockStories, {
      CLEF_ENABLED: 'true',
      CLEF_BASE_URL: 'https://clef.create360.ai/v1',
      CLEF_FALLBACK_BASE_URL: 'https://clef.aiurl.tw/v1',
    }, {
      batchSize: 2,
    })

    assert.equal(result.length, 4)
    // Primary failed in batch 1 and should be circuit-broken in batch 2
    assert.deepEqual(requestedUrls, [
      'https://clef.create360.ai/v1/systemone',
      'https://clef.aiurl.tw/v1/systemone',
      'https://clef.aiurl.tw/v1/systemone',
    ])
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('scoreStoriesWithDecision includes recent episode context in decision instructions when topicArchive is provided', async () => {
  const mockStories: Story[] = [
    { id: 's1', title: 'Anthropic follow-up post', source: 'hacker-news' },
  ]
  let capturedInstructions = ''
  const originalFetch = globalThis.fetch

  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(init?.body as string)
    const qKey = Object.keys(body.questions)[0]
    capturedInstructions = body.questions[qKey].instructions
    return new Response(JSON.stringify({
      model: 'clef-flash',
      answers: { [qKey]: { type: 'noul', noul: 0.3 } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  try {
    const scored = await scoreStoriesWithDecision(mockStories, { CLEF_ENABLED: 'true' }, {
      displayDate: '2026-12-23',
      topicArchive: {
        version: 1,
        entries: [
          {
            date: '2026-12-22',
            episodeTitle: '2026-12-22 Anthropic Pretraining Ban',
            topics: [{ title: 'Anthropic Guardrails', keywords: ['Anthropic'], summary: 'Ban' }],
          },
        ],
      },
    })
    assert.equal(scored.length, 1)
    assert.equal(scored[0].decisionScore, 0.3)
    assert.match(capturedInstructions, /Recent episodes already covered:/)
    assert.match(capturedInstructions, /2026-12-22 Anthropic Pretraining Ban/)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})



