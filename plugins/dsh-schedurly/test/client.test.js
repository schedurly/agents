import assert from 'node:assert/strict'
import test from 'node:test'
import { SchedurlyClient, newIdempotencyKey } from '../lib/client.js'
import { cleanKey, normalizeConfig, resolveApiKey } from '../lib/config.js'

const KEY = 'test-key-not-real-1234'

function fakeFetch(responses) {
  const calls = []
  const fn = async (url, init) => {
    calls.push({ url: String(url), init })
    const next = responses.shift()
    if (next instanceof Error) throw next
    return new Response(next.body === undefined ? '' : JSON.stringify(next.body), {
      status: next.status ?? 200,
      headers: { 'content-type': 'application/json', ...(next.headers || {}) },
    })
  }
  fn.calls = calls
  return fn
}

function client(responses, configOverrides = {}, env = {}) {
  const fetch = fakeFetch(responses)
  const c = new SchedurlyClient(
    normalizeConfig({ apiKey: KEY, ...configOverrides }),
    { fetch, env, readFile: () => { throw new Error('no file') } },
  )
  return { c, fetch }
}

test('cleanKey strips pasted prefixes and rejects whitespace inside', () => {
  assert.equal(cleanKey(`Bearer ${KEY}`), KEY)
  assert.equal(cleanKey(`SCHEDURLY_API_KEY="${KEY}"`), KEY)
  assert.equal(cleanKey(`export SCHEDURLY_API_KEY=${KEY}\n`), KEY)
  assert.equal(cleanKey('two words'), '')
  assert.equal(cleanKey(undefined), '')
})

test('resolveApiKey prefers config, then env, then the key file', () => {
  const cfg = normalizeConfig({})
  const readFile = () => `${KEY}-file\n`
  assert.deepEqual(resolveApiKey(normalizeConfig({ apiKey: KEY }), { env: { SCHEDURLY_API_KEY: 'x' }, readFile }), { key: KEY, source: 'config' })
  assert.deepEqual(resolveApiKey(cfg, { env: { SCHEDURLY_API_KEY: `${KEY}-env` }, readFile }), { key: `${KEY}-env`, source: 'env' })
  assert.deepEqual(resolveApiKey(cfg, { env: {}, readFile }), { key: `${KEY}-file`, source: 'file' })
  const none = resolveApiKey(cfg, { env: { DSH_HOME: '/tmp/dsh-home' }, readFile: () => { throw new Error('ENOENT') } })
  assert.equal(none.key, '')
  assert.equal(none.keyFile, '/tmp/dsh-home/schedurly-api-key')
})

test('requests send the bearer key to the configured base URL only', async () => {
  const { c, fetch } = client([{ body: { channels: [] } }])
  assert.deepEqual(await c.listChannels(), { channels: [] })
  assert.equal(fetch.calls[0].url, 'https://api.schedurly.com/v1/channels')
  assert.equal(fetch.calls[0].init.headers.Authorization, `Bearer ${KEY}`)
  assert.equal(fetch.calls[0].init.method, 'GET')
})

test('missing key fails with setup instructions and no request', async () => {
  const fetch = fakeFetch([])
  const c = new SchedurlyClient(normalizeConfig({}), { fetch, env: {}, readFile: () => { throw new Error('no') } })
  await assert.rejects(c.listChannels(), err => {
    assert.equal(err.code, 'missing_api_key')
    assert.match(err.message, /SCHEDURLY_API_KEY/)
    assert.match(err.message, /Never ask the user to paste the key/)
    return true
  })
  assert.equal(fetch.calls.length, 0)
})

test('createPost sends a distinct Idempotency-Key per new post', async () => {
  const { c, fetch } = client([{ body: { post: { id: 'a' } } }, { body: { post: { id: 'b' } } }])
  await c.createPost({ content: 'x', channelIds: ['0123456789abcdef01234567'] })
  await c.createPost({ content: 'y', channelIds: ['0123456789abcdef01234567'] })
  const [k1, k2] = fetch.calls.map(call => call.init.headers['Idempotency-Key'])
  assert.match(k1, /^[A-Za-z0-9_-]{16,128}$/)
  assert.notEqual(k1, k2)
  assert.equal(fetch.calls[0].init.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(fetch.calls[0].init.body), { content: 'x', channelIds: ['0123456789abcdef01234567'] })
})

test('a network failure on createPost retries once with the same key', async () => {
  const { c, fetch } = client([new TypeError('socket hang up'), { body: { post: { id: 'a' } } }])
  await c.createPost({ content: 'x', channelIds: ['0123456789abcdef01234567'] })
  assert.equal(fetch.calls.length, 2)
  assert.equal(fetch.calls[0].init.headers['Idempotency-Key'], fetch.calls[1].init.headers['Idempotency-Key'])
})

test('DELETE is not retried after a network failure', async () => {
  const { c, fetch } = client([new TypeError('reset')])
  await assert.rejects(c.cancelPost('0123456789abcdef01234567'), /Could not reach Schedurly/)
  assert.equal(fetch.calls.length, 1)
})

test('429 with a short Retry-After is retried; a long one is reported', async () => {
  const short = client([{ status: 429, headers: { 'retry-after': '0' }, body: { error: { code: 'rate_limited', message: 'Slow down' } } }, { body: { ok: true } }])
  assert.deepEqual(await short.c.account(), { ok: true })
  assert.equal(short.fetch.calls.length, 2)

  const long = client([{ status: 429, headers: { 'retry-after': '60' }, body: { error: { code: 'rate_limited', message: 'Slow down' } } }])
  await assert.rejects(long.c.account(), err => {
    assert.equal(err.status, 429)
    assert.equal(err.retryAfter, 60)
    assert.match(err.message, /Retry after 60 seconds/)
    return true
  })
})

test('API errors keep the server message and code', async () => {
  const { c } = client([{ status: 409, body: { error: { code: 'request_failed', message: 'Publishing has already started.' } } }])
  await assert.rejects(c.cancelPost('0123456789abcdef01234567'), err => {
    assert.equal(err.status, 409)
    assert.match(err.message, /Schedurly API error 409 \(request_failed\): Publishing has already started\./)
    return true
  })
})

test('analytics passes the range as a query parameter', async () => {
  const { c, fetch } = client([{ body: { status: 'ready', metrics: [] } }])
  await c.channelAnalytics('0123456789abcdef01234567', 90)
  assert.equal(fetch.calls[0].url, 'https://api.schedurly.com/v1/channels/0123456789abcdef01234567/analytics?range=90')
})

test('newIdempotencyKey matches the API format', () => {
  assert.match(newIdempotencyKey(), /^[A-Za-z0-9_-]{16,128}$/)
})
