import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createLlmConfigs, runWithLlmFallback, streamOpenAiChatCompletion } from '../workflow/llm'

describe('LLM fallback configuration', () => {
  it('keeps the primary provider first and reads independent fallback settings', () => {
    const configs = createLlmConfigs({
      LLM_PRIMARY_API_KEY: 'primary-secret',
      LLM_PRIMARY_BASE_URL: 'https://primary.example/v1/',
      LLM_PRIMARY_MODEL: 'primary-model',
      LLM_PRIMARY_THINKING_MODEL: 'primary-thinking-model',
      LLM_FALLBACK_1_API_KEY: 'fallback-secret',
      LLM_FALLBACK_1_BASE_URL: 'https://fallback.example/v1/',
      LLM_FALLBACK_1_MODEL: 'fallback-model',
      LLM_FALLBACK_1_THINKING_MODEL: 'fallback-thinking-model',
    })

    assert.deepEqual(configs, [
      {
        id: 'primary',
        apiKey: 'primary-secret',
        baseUrl: 'https://primary.example/v1',
        model: 'primary-model',
        thinkingModel: 'primary-thinking-model',
      },
      {
        id: 'fallback-1',
        apiKey: 'fallback-secret',
        baseUrl: 'https://fallback.example/v1',
        model: 'fallback-model',
        thinkingModel: 'fallback-thinking-model',
      },
    ])
  })

  it('skips empty fallback slots and inherits primary endpoint defaults', () => {
    const configs = createLlmConfigs({
      LLM_PRIMARY_API_KEY: 'primary-key',
      LLM_PRIMARY_BASE_URL: 'https://primary.example/v1',
      LLM_PRIMARY_MODEL: 'primary-model',
      LLM_FALLBACK_2_API_KEY: 'fallback-key',
    })

    assert.deepEqual(configs.map(config => ({
      id: config.id,
      baseUrl: config.baseUrl,
      model: config.model,
      thinkingModel: config.thinkingModel,
    })), [
      {
        id: 'primary',
        baseUrl: 'https://primary.example/v1',
        model: 'primary-model',
        thinkingModel: 'primary-model',
      },
      {
        id: 'fallback-2',
        baseUrl: 'https://primary.example/v1',
        model: 'primary-model',
        thinkingModel: 'primary-model',
      },
    ])
  })

  it('falls back to default Magpie endpoint and model when endpoint/model unconfigured', () => {
    const configs = createLlmConfigs({ LLM_PRIMARY_API_KEY: 'test-key' })
    assert.deepEqual(configs, [
      {
        id: 'primary',
        apiKey: 'test-key',
        baseUrl: 'https://llm.glsoft.ai/v1',
        model: 'group/do',
        thinkingModel: 'group/do',
      },
    ])
  })

  it('configures multi-tier cross-provider fallbacks avoiding single point of failure', () => {
    const configs = createLlmConfigs({
      LLM_PRIMARY_API_KEY: 'primary-key',
      LLM_FALLBACK_1_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      LLM_FALLBACK_1_MODEL: 'gemini-3.8-flash',
      GEMINI_DECISION_API_KEY: 'inherited-gemini-key',
    })
    assert.deepEqual(configs, [
      {
        id: 'primary',
        apiKey: 'primary-key',
        baseUrl: 'https://llm.glsoft.ai/v1',
        model: 'group/do',
        thinkingModel: 'group/do',
      },
      {
        id: 'fallback-1',
        apiKey: 'inherited-gemini-key',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-3.8-flash',
        thinkingModel: 'gemini-3.8-flash',
      },
    ])
  })

  it('does not synthesize phantom Google fallbacks for unconfigured slots or duplicate identical configs', () => {
    const configs = createLlmConfigs({
      OPENAI_API_SECRET: 'primary-secret',
      OPENAI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
      OPENAI_MODEL: 'gemini-3.8-flash',
      GEMINI_DECISION_API_KEY: 'shared-gemini-key',
      LLM_FALLBACK_1_API_KEY: 'shared-gemini-key',
      LLM_FALLBACK_2_API_KEY: 'shared-gemini-key',
    })

    assert.deepEqual(configs.map(c => c.id), ['primary', 'fallback-1'])
  })
})

describe('LLM fallback execution', () => {
  it('tries providers in order and stops after the first success', async () => {
    const configs = createLlmConfigs({
      LLM_PRIMARY_API_KEY: 'primary-key',
      LLM_PRIMARY_MODEL: 'primary-model',
      LLM_FALLBACK_1_API_KEY: 'fallback-key',
      LLM_FALLBACK_1_MODEL: 'fallback-model',
    })
    const attempts: string[] = []

    const result = await runWithLlmFallback(configs, 'test operation', async (config) => {
      attempts.push(config.id)
      if (config.id === 'primary') {
        throw Object.assign(new Error('bad request'), { statusCode: 400 })
      }
      return `${config.id}-success`
    })

    assert.equal(result, 'fallback-1-success')
    assert.deepEqual(attempts, ['primary', 'fallback-1'])
  })

  it('rethrows the single provider error when only one provider is configured', async () => {
    const configs = createLlmConfigs({
      LLM_PRIMARY_API_KEY: 'primary-key',
      LLM_PRIMARY_MODEL: 'primary-model',
    })
    const singleError = new Error('primary failed')

    await assert.rejects(
      runWithLlmFallback(configs, 'test operation', async () => {
        throw singleError
      }),
      error => error === singleError,
    )
  })

  it('aggregates all provider attempt summaries when multiple configured providers fail', async () => {
    const configs = createLlmConfigs({
      LLM_PRIMARY_API_KEY: 'primary-key',
      LLM_PRIMARY_MODEL: 'primary-model',
      LLM_FALLBACK_1_API_KEY: 'fallback-key',
      LLM_FALLBACK_1_MODEL: 'fallback-model',
    })
    const lastError = Object.assign(new Error('HTTP 400: Please pass a valid API key'), {
      name: 'AI_APICallError',
      statusCode: 400,
    })

    await assert.rejects(
      runWithLlmFallback(configs, 'test operation', async (config) => {
        if (config.id === 'fallback-1') {
          throw lastError
        }
        throw Object.assign(new Error('HTTP 401: invalid magpie key'), {
          name: 'AI_APICallError',
          statusCode: 401,
        })
      }),
      (error: Error) => {
        assert.equal(error.name, 'AI_APICallError')
        assert.equal(error.cause, lastError)
        assert.match(error.message, /\[primary:primary-model\] HTTP 401/)
        assert.match(error.message, /\[fallback-1:fallback-model\] HTTP 400/)
        return true
      },
    )
  })

  it('wraps empty or workerd <none> error messages in a fresh Error with all provider attempt summaries', async () => {
    const configs = createLlmConfigs({
      LLM_PRIMARY_API_KEY: 'primary-key',
      LLM_PRIMARY_MODEL: 'group/do',
      LLM_FALLBACK_1_API_KEY: 'fallback-key',
      LLM_FALLBACK_1_MODEL: 'gemini-4-hydrogen',
    })
    const primaryError = new Error('invalid dialogue line at index 0')
    const fallbackError = Object.assign(new Error('<none>'), {
      name: 'AI_APICallError',
      statusCode: 524,
      responseBody: 'error code: 524',
    })

    await assert.rejects(
      runWithLlmFallback(configs, 'generate podcast script', async (config) => {
        throw config.id === 'primary' ? primaryError : fallbackError
      }),
      (error: Error) => {
        assert.equal(error.name, 'AI_APICallError')
        assert.equal(error.cause, fallbackError)
        assert.match(error.message, /\[primary:group\/do\] invalid dialogue line at index 0/)
        assert.match(error.message, /\[fallback-1:gemini-4-hydrogen\] HTTP 524 error code: 524/)
        return true
      },
    )
  })

  it('continues to read the legacy primary names during migration', () => {
    const configs = createLlmConfigs({
      OPENAI_API_SECRET: 'legacy-secret',
      OPENAI_BASE_URL: 'https://legacy.example/v1',
      OPENAI_MODEL: 'legacy-model',
    })

    assert.equal(configs[0]?.apiKey, 'legacy-secret')
    assert.equal(configs[0]?.baseUrl, 'https://legacy.example/v1')
    assert.equal(configs[0]?.model, 'legacy-model')
  })

  it('parses split SSE chunks, ignores reasoning-only deltas, and captures usage + finishReason', async () => {
    const encoder = new TextEncoder()
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(': keepalive\n\ndata: {"choices":[{"delta":{"reasoning_content":"secret thinking"},"finish_reason":null}]}\n\n'))
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"conte'))
        controller.enqueue(encoder.encode('nt":"Hello "},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{"content":"World!"},"finish_reason":"stop"}],"usage":{"total_tokens":42}}\n\ndata: [DONE]\n\n'))
        controller.close()
      },
    })

    const result = await streamOpenAiChatCompletion({
      config: {
        id: 'primary',
        apiKey: 'secret',
        baseUrl: 'https://llm.example/v1/',
        model: 'group/do',
        thinkingModel: 'group/do',
      },
      model: 'group/do',
      system: 'sys',
      prompt: 'hi',
      fetchImpl: async () => new Response(sseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream; charset=utf-8' },
      }),
    })

    assert.equal(result.text, 'Hello World!')
    assert.equal(result.finishReason, 'stop')
    assert.deepEqual(result.usage, { total_tokens: 42 })
  })

  it('throws descriptive AI_APICallError on SSE error payloads and non-200 responses', async () => {
    const encoder = new TextEncoder()
    const errStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"error":{"message":"upstream stream aborted"}}\n\n'))
        controller.close()
      },
    })

    const baseConfig = {
      id: 'primary',
      apiKey: 'secret',
      baseUrl: 'https://llm.example/v1',
      model: 'group/do',
      thinkingModel: 'group/do',
    }

    await assert.rejects(
      streamOpenAiChatCompletion({
        config: baseConfig,
        model: 'group/do',
        system: 'sys',
        prompt: 'hi',
        fetchImpl: async () => new Response(errStream, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        }),
      }),
      /upstream stream aborted/,
    )

    await assert.rejects(
      streamOpenAiChatCompletion({
        config: baseConfig,
        model: 'group/do',
        system: 'sys',
        prompt: 'hi',
        fetchImpl: async () => new Response('error code: 524', { status: 524 }),
      }),
      (error: Error & { statusCode?: number, responseBody?: string }) => {
        assert.equal(error.name, 'AI_APICallError')
        assert.equal(error.statusCode, 524)
        assert.equal(error.responseBody, 'error code: 524')
        return true
      },
    )
  })
})
