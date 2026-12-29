import type { WorkflowParams } from '../workflow/types'
import type { NormalizedWorkflowParams } from './workflow-security'
import {
  authenticateWorkflowRequest,
  buildWorkflowInstanceId,
  createIdempotentWorkflowInstance,
  getCalendarDate,
  getScheduledVariant,
  isValidCalendarDate,
  parseTimezoneOffset,
  parseWorkflowRequest,
  resolveOperationDate,
} from './workflow-security'

export { PodcastAudioWorkflow } from '../workflow/audio'
export { PodcastScriptWorkflow } from '../workflow/index'

interface Env extends CloudflareEnv {
  HACKER_NEWS_WORKFLOW: Workflow<WorkflowParams>
  HACKER_NEWS_AUDIO_WORKFLOW: Workflow<WorkflowParams>
  HACKER_NEWS_KV: KVNamespace
  HACKER_NEWS_R2: R2Bucket
  API_SECRET_TOKEN?: string
  WORKER_ENV?: string
  TIMEZONE_OFFSET?: string
}

const VIDEO_UPLOAD_KEY_PATTERN = /^videos\/\d{4}\/\d{2}\/\d{2}\/[a-z0-9][a-z0-9-]{0,63}\/(?:manifest\.json|[a-z0-9][\w-]*\.(?:mp4|jpg))$/i

function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}) {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...headers,
    },
  })
}

function requestErrorResponse(error: {
  status: number
  code: string
  message: string
}) {
  const headers: HeadersInit = {}
  if (error.status === 401) {
    headers['WWW-Authenticate'] = 'Bearer realm="workflow"'
  }

  return jsonResponse({
    error: {
      code: error.code,
      message: error.message,
    },
  }, error.status, headers)
}

async function startWorkflow(
  params: NormalizedWorkflowParams,
  env: Env,
  idempotencyKey?: string | null,
) {
  const runEnv = env.WORKER_ENV || 'production'
  const timezoneOffset = parseTimezoneOffset(env.TIMEZONE_OFFSET)
  const operationDate = resolveOperationDate(params.today, new Date(), timezoneOffset)
  const workflowParams: NormalizedWorkflowParams = {
    ...params,
    today: operationDate,
  }

  let instanceId: string
  try {
    instanceId = await buildWorkflowInstanceId({
      runEnv,
      operationDate,
      params,
      idempotencyKey,
    })
  }
  catch {
    return requestErrorResponse({
      status: 400,
      code: 'INVALID_IDEMPOTENCY_KEY',
      message: params.force
        ? 'A valid Idempotency-Key is required when force is true'
        : 'Idempotency-Key is invalid',
    })
  }

  const workflow = params.phase === 'audio'
    ? env.HACKER_NEWS_AUDIO_WORKFLOW
    : env.HACKER_NEWS_WORKFLOW

  try {
    const { instance, duplicateDetected } = await createIdempotentWorkflowInstance(workflow, {
      id: instanceId,
      params: workflowParams,
    })
    let statusDetails: unknown = null
    try {
      statusDetails = await instance.status()
    }
    catch (statusError) {
      console.warn('Workflow instance created/retrieved but status lookup failed', {
        id: instance.id,
        phase: params.phase,
        error: statusError,
      })
    }
    const instanceDetails = {
      id: instance.id,
      params: workflowParams,
      details: statusDetails,
    }

    if (duplicateDetected) {
      console.info('Returning existing Workflow instance', { id: instance.id, params })
      return jsonResponse({
        message: 'Workflow instance already exists for this operation',
        existingInstance: instanceDetails,
        duplicateDetected: true,
      })
    }

    console.info('Created Workflow instance', { id: instance.id, params })
    return jsonResponse({
      ...instanceDetails,
      duplicateDetected: false,
    }, 202)
  }
  catch (error) {
    console.error('Failed to create or retrieve Workflow instance', {
      instanceId,
      phase: params.phase,
      error,
    })
    return requestErrorResponse({
      status: 503,
      code: 'WORKFLOW_UNAVAILABLE',
      message: 'Workflow could not be started',
    })
  }
}

export default {
  async getScript(request: Request, env: Env) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse(
        {
          error: {
            code: 'METHOD_NOT_ALLOWED',
            message: 'Only GET and HEAD are supported on /script',
          },
        },
        405,
        { Allow: 'GET, HEAD' },
      )
    }

    const auth = authenticateWorkflowRequest(request, env.API_SECRET_TOKEN)
    if (!auth.ok) {
      return jsonResponse(
        {
          error: {
            code: auth.code,
            message: auth.message,
          },
        },
        auth.status,
        auth.status === 401 ? { 'WWW-Authenticate': 'Bearer realm="daily-podcast-workflow"' } : {},
      )
    }

    const url = new URL(request.url)
    const today = url.searchParams.get('today')?.trim()
    const rawVariant = (url.searchParams.get('variant') || url.searchParams.get('type') || 'hacker-news').trim()

    if (today && !isValidCalendarDate(today)) {
      return jsonResponse(
        {
          error: {
            code: 'INVALID_PARAMS',
            message: 'Invalid date parameter',
          },
        },
        400,
      )
    }

    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(rawVariant)) {
      return jsonResponse(
        {
          error: {
            code: 'INVALID_PARAMS',
            message: 'Invalid variant parameter',
          },
        },
        400,
      )
    }

    const runEnv = env.WORKER_ENV || 'production'
    const displayDate = today || getCalendarDate(new Date(), parseTimezoneOffset(env.TIMEZONE_OFFSET))
    const normalizedVariant = rawVariant === 'main' ? 'hacker-news' : rawVariant
    const scriptKey = `script:${runEnv}:${normalizedVariant}:${displayDate}`

    const data = await env.HACKER_NEWS_KV.get(scriptKey)

    if (!data) {
      return jsonResponse(
        {
          error: {
            code: 'NOT_FOUND',
            message: 'Script not found',
          },
        },
        404,
      )
    }

    return new Response(data, {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    })
  },

  async uploadVideoArtifact(request: Request, env: Env) {
    if (request.method !== 'POST') {
      return jsonResponse({
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: 'Use POST to upload video artifacts',
        },
      }, 405, { Allow: 'POST' })
    }

    const authResult = authenticateWorkflowRequest(request, env.API_SECRET_TOKEN)
    if (!authResult.ok) {
      return requestErrorResponse(authResult)
    }

    const url = new URL(request.url)
    const objectKey = (url.searchParams.get('key') || '').trim()
    if (!objectKey || objectKey.includes('..') || !VIDEO_UPLOAD_KEY_PATTERN.test(objectKey)) {
      return jsonResponse({
        error: {
          code: 'INVALID_PARAMS',
          message: 'Invalid video object key',
        },
      }, 400)
    }

    if (!request.body) {
      return jsonResponse({
        error: {
          code: 'INVALID_PARAMS',
          message: 'Request body is required',
        },
      }, 400)
    }

    const contentType = request.headers.get('content-type') || (
      objectKey.endsWith('.mp4')
        ? 'video/mp4'
        : objectKey.endsWith('.jpg')
          ? 'image/jpeg'
          : 'application/json; charset=utf-8'
    )
    const cacheControl = request.headers.get('x-cache-control') || (
      objectKey.endsWith('manifest.json')
        ? 'public, max-age=300'
        : 'public, max-age=31536000, immutable'
    )

    await env.HACKER_NEWS_R2.put(objectKey, request.body, {
      httpMetadata: {
        contentType,
        cacheControl,
      },
    })

    return jsonResponse({ ok: true, key: objectKey }, 201)
  },

  async fetch(request: Request, env: Env) {
    const url = new URL(request.url)

    if (url.pathname === '/workflow') {
      if (request.method !== 'POST') {
        return jsonResponse({
          error: {
            code: 'METHOD_NOT_ALLOWED',
            message: 'Use POST to trigger a Workflow',
          },
        }, 405, { Allow: 'POST' })
      }

      const authResult = authenticateWorkflowRequest(request, env.API_SECRET_TOKEN)
      if (!authResult.ok) {
        if (authResult.code === 'AUTH_NOT_CONFIGURED') {
          console.error('API_SECRET_TOKEN is not configured')
        }
        return requestErrorResponse(authResult)
      }

      const parseResult = await parseWorkflowRequest(request)
      if (!parseResult.ok) {
        return requestErrorResponse(parseResult)
      }

      return startWorkflow(
        parseResult.params,
        env,
        request.headers.get('idempotency-key'),
      )
    }

    // Handle script preview endpoint
    if (url.pathname === '/script') {
      return this.getScript(request, env)
    }

    if (url.pathname === '/videos/upload') {
      return this.uploadVideoArtifact(request, env)
    }

    // Redirect to our Web application instead of the original author's site
    return Response.redirect('https://podcast.david888.com/')
  },
  async scheduled(event: ScheduledEvent, env: Env) {
    console.info('scheduled event', event.cron)
    const variant = getScheduledVariant(event.cron)
    const response = await startWorkflow({
      variant,
      phase: 'script',
      force: false,
    }, env)

    if (!response.ok) {
      throw new Error(`Scheduled Workflow trigger failed for ${variant} with status ${response.status}`)
    }
  },
}
