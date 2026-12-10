import { randomUUID } from 'node:crypto'
import { resolveApiKey } from './config.js'

const VERSION = '0.1.0'
const USER_AGENT = `dsh-schedurly/${VERSION}`

/** A failed Schedurly request with the HTTP status and API error code. */
export class SchedurlyError extends Error {
  constructor(message, { status, code, retryAfter } = {}) {
    super(message)
    this.name = 'SchedurlyError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

const STATUS_HINTS = {
  400: 'Check the input.',
  401: 'The API key was rejected. Create a new key in Schedurly under API & integrations and update it on this machine.',
  403: 'This API key lacks the permission for this action, or the plan does not include it.',
  404: 'That item does not exist in this Schedurly account.',
  409: 'A conflicting request is in progress or the post is already being published.',
  429: 'Rate limit reached (120 requests per minute per account).',
}

/** A fresh Idempotency-Key that matches the API's 16-128 [A-Za-z0-9_-] rule. */
export function newIdempotencyKey() {
  return `dsh-${randomUUID()}`
}

function parseRetryAfter(value) {
  if (!value) return undefined
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return seconds
  const date = Date.parse(value)
  if (Number.isFinite(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000))
  return undefined
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Minimal client for the Schedurly REST API. The key is read from the local
 * machine on every request and is only ever sent to the configured base URL.
 */
export class SchedurlyClient {
  constructor(config, { fetch: fetchImpl = globalThis.fetch, env, readFile } = {}) {
    this.config = config
    this.fetch = fetchImpl
    this.keyOptions = { env, readFile }
  }

  keyStatus() {
    return resolveApiKey(this.config, this.keyOptions)
  }

  requireKey() {
    const resolved = this.keyStatus()
    if (!resolved.key) {
      throw new SchedurlyError(
        'No Schedurly API key is configured on this machine. Ask the user to create a key in Schedurly under '
        + `API & integrations and save it in the SCHEDURLY_API_KEY environment variable or in ${resolved.keyFile}. `
        + 'Never ask the user to paste the key into the conversation.',
        { code: 'missing_api_key' },
      )
    }
    return resolved.key
  }

  /**
   * Send one request. GET requests and POST requests that carry an
   * Idempotency-Key are retried once after a network failure, and 429
   * responses are retried when Retry-After is within `maxRetryWaitSeconds`.
   */
  async request(method, path, { query, body, idempotencyKey, signal } = {}) {
    const key = this.requireKey()
    const url = new URL(this.config.baseUrl + path)
    for (const [name, value] of Object.entries(query || {})) {
      if (value !== undefined && value !== null) url.searchParams.set(name, String(value))
    }
    const headers = {
      Accept: 'application/json',
      Authorization: `Bearer ${key}`,
      'User-Agent': USER_AGENT,
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey
    const retriable = method === 'GET' || Boolean(idempotencyKey)

    let networkRetries = retriable ? 1 : 0
    let rateRetries = 2
    for (;;) {
      const timeout = AbortSignal.timeout(this.config.timeoutMs)
      const composed = signal ? AbortSignal.any([signal, timeout]) : timeout
      let res
      try {
        res = await this.fetch(url, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: composed,
        })
      } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error
        if (networkRetries > 0) {
          networkRetries -= 1
          continue
        }
        const timedOut = timeout.aborted
        throw new SchedurlyError(
          timedOut
            ? `Schedurly did not respond within ${Math.round(this.config.timeoutMs / 1000)} seconds.`
              + (idempotencyKey ? ' Check schedurly_list_posts before creating the post again.' : '')
            : `Could not reach Schedurly: ${error?.message || String(error)}`,
          { code: timedOut ? 'timeout' : 'network_error' },
        )
      }

      if (res.status === 429) {
        const retryAfter = parseRetryAfter(res.headers.get('retry-after'))
        if (rateRetries > 0 && retryAfter !== undefined && retryAfter <= this.config.maxRetryWaitSeconds) {
          rateRetries -= 1
          await res.body?.cancel().catch(() => {})
          await sleep(retryAfter * 1000, signal)
          continue
        }
        throw await this.toError(res, retryAfter)
      }
      if (!res.ok) throw await this.toError(res)
      const text = await res.text()
      if (!text.trim()) return {}
      try {
        return JSON.parse(text)
      } catch {
        throw new SchedurlyError('Schedurly returned a response that is not JSON.', { status: res.status, code: 'bad_response' })
      }
    }
  }

  async toError(res, retryAfter) {
    let code
    let message
    try {
      const data = JSON.parse(await res.text())
      code = data?.error?.code
      message = data?.error?.message
    } catch {
      // Non-JSON error body: fall back to the status hint.
    }
    const hint = STATUS_HINTS[res.status] || ''
    let text = `Schedurly API error ${res.status}${code ? ` (${code})` : ''}: ${message || hint || res.statusText || 'request failed'}`
    if (message && hint && res.status !== 400) text += ` ${hint}`
    if (res.status === 429 && retryAfter !== undefined) text += ` Retry after ${retryAfter} seconds.`
    return new SchedurlyError(text, { status: res.status, code, retryAfter })
  }

  account(opts) { return this.request('GET', '/account', opts) }
  listChannels(opts) { return this.request('GET', '/channels', opts) }
  channelOptions(id, opts) { return this.request('GET', `/channels/${encodeURIComponent(id)}/options`, opts) }
  pinterestBoards(id, opts) { return this.request('GET', `/channels/${encodeURIComponent(id)}/boards`, opts) }
  channelAnalytics(id, range, opts) {
    return this.request('GET', `/channels/${encodeURIComponent(id)}/analytics`, { ...opts, query: { range } })
  }
  listMedia(query, opts) { return this.request('GET', '/media', { ...opts, query }) }
  listPosts(query, opts) { return this.request('GET', '/posts', { ...opts, query }) }
  getPost(id, opts) { return this.request('GET', `/posts/${encodeURIComponent(id)}`, opts) }
  createPost(body, opts = {}) {
    return this.request('POST', '/posts', { ...opts, body, idempotencyKey: opts.idempotencyKey || newIdempotencyKey() })
  }
  cancelPost(id, opts) { return this.request('DELETE', `/posts/${encodeURIComponent(id)}`, opts) }
  prepareUpload(body, opts) { return this.request('POST', '/media/uploads', { ...opts, body }) }
  completeUpload(id, opts) { return this.request('POST', `/media/uploads/${encodeURIComponent(id)}/complete`, opts) }
}
