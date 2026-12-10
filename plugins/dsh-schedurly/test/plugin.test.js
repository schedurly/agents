import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { apply, createApprovalGate, inject, name } from '../index.js'
import { unsupportedKeywords } from '../lib/validate.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const KEY = 'test-key-not-real-0000'
const CHANNEL = '0123456789abcdef01234567'
const POST = '89abcdef0123456789abcdef'

/** Local stand-in for api.schedurly.com that records every request. */
async function startApi() {
  const requests = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks)
    const url = new URL(req.url, 'http://x')
    const entry = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, raw }
    try { entry.body = raw.length ? JSON.parse(raw) : undefined } catch { entry.body = undefined }
    requests.push(entry)
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (url.pathname.startsWith('/v1/') && req.headers.authorization !== `Bearer ${KEY}`) {
      return send(401, { error: { code: 'unauthorized', message: 'Invalid API key.' } })
    }
    const p = url.pathname
    if (req.method === 'GET' && p === '/v1/account') return send(200, { id: 'u1', plan: 'Pro', permissions: ['channels:read'] })
    if (req.method === 'GET' && p === '/v1/channels') return send(200, { channels: [{ id: CHANNEL, platform: 'linkedin', name: 'Acme' }] })
    if (req.method === 'GET' && p === `/v1/channels/${CHANNEL}/options`) return send(200, { platform: 'linkedin', settings: {} })
    if (req.method === 'GET' && p === `/v1/channels/${CHANNEL}/boards`) return send(200, { boards: [] })
    if (req.method === 'GET' && p === `/v1/channels/${CHANNEL}/analytics`) return send(200, { status: 'ready', metrics: [{ name: 'impressions', total: 10 }] })
    if (req.method === 'GET' && p === '/v1/media') return send(200, { media: [], nextCursor: null })
    if (req.method === 'GET' && p === '/v1/posts') return send(200, { posts: [], nextCursor: null })
    if (req.method === 'GET' && p === `/v1/posts/${POST}`) return send(200, { post: { id: POST, status: 'scheduled' }, results: [] })
    if (req.method === 'POST' && p === '/v1/posts') return send(200, { post: { id: POST, status: entry.body.scheduleDate ? 'scheduled' : 'draft' } })
    if (req.method === 'DELETE' && p === `/v1/posts/${POST}`) return send(200, { canceled: true })
    if (req.method === 'POST' && p === '/v1/media/uploads') {
      return send(200, { uploadId: 'up1', uploadUrl: `https://storage.example/put/up1`, method: 'PUT', headers: { 'Content-Type': entry.body.fileType, 'x-amz-checksum-sha256': entry.body.checksum }, expiresIn: 900 })
    }
    if (req.method === 'POST' && p === '/v1/media/uploads/up1/complete') return send(200, { media: { id: 'm1' } })
    return send(404, { error: { code: 'not_found', message: 'API endpoint not found.' } })
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return { requests, baseUrl: `http://127.0.0.1:${port}/v1`, close: () => new Promise(r => server.close(r)) }
}

/** The slice of a Cordis context the plugin uses. */
function fakeCtx() {
  const tools = new Map()
  const listeners = []
  return {
    tools: {
      register(definition) {
        assert.ok(!tools.has(definition.name), `duplicate tool ${definition.name}`)
        tools.set(definition.name, definition)
        return () => tools.delete(definition.name)
      },
    },
    on(event, listener) { listeners.push({ event, listener }) },
    registered: tools,
    listeners,
  }
}

function exec(name, args) {
  return { callId: 'c1', name, arguments: args, signal: new AbortController().signal }
}

async function call(ctx, name, args = {}) {
  const tool = ctx.registered.get(name)
  assert.ok(tool, `tool ${name} is registered`)
  const value = await tool.execute(Object.freeze(args), exec(name, args))
  const content = tool.output.render(args, value)
  assert.equal(content[0].type, 'text')
  return value
}

const EXPECTED_TOOLS = [
  'schedurly_get_account',
  'schedurly_list_channels',
  'schedurly_get_channel_options',
  'schedurly_list_pinterest_boards',
  'schedurly_channel_analytics',
  'schedurly_list_media',
  'schedurly_upload_media',
  'schedurly_list_posts',
  'schedurly_get_post',
  'schedurly_create_draft',
  'schedurly_schedule_post',
  'schedurly_cancel_post',
]

test('package manifest is a DSH bundle whose patch inserts the package by name', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-schedurly')
  assert.deepEqual(pkg.dsh.bundle, { patch: './cordis.patch.yml' })
  assert.equal(pkg.dsh.client, undefined)
  const patch = readFileSync(join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patch, /^- insert:\n {4}- id: dsh-schedurly\n {6}name: dsh-schedurly\n$/)
  assert.equal(name, 'dsh-schedurly')
  assert.deepEqual(inject, ['tools'])
  assert.deepEqual(Object.keys(pkg.dependencies || {}), [])
})

test('apply registers every tool with a DSH-compatible schema', () => {
  const ctx = fakeCtx()
  apply(ctx, { apiKey: KEY })
  assert.deepEqual([...ctx.registered.keys()], EXPECTED_TOOLS)
  for (const tool of ctx.registered.values()) {
    assert.match(tool.name, /^[a-z0-9_]{1,64}$/)
    assert.ok(tool.description.length > 20)
    assert.equal(tool.parameters.type, 'object')
    assert.deepEqual(unsupportedKeywords(tool.parameters), [], `${tool.name} uses only the DSH schema subset`)
    for (const req of tool.parameters.required) assert.ok(tool.parameters.properties[req], `${tool.name} requires a declared field`)
    assert.deepEqual(tool.output.schema, {})
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(typeof tool.execute, 'function')
    assert.ok(tool.timeoutMs > 0)
    assert.equal(tool.presentCall({}).card, 'generic')
  }
  assert.equal(ctx.listeners.length, 1)
  assert.equal(ctx.listeners[0].event, 'tools/pre-execute')
})

test('the schedule tool tells the agent to get approval first', () => {
  const ctx = fakeCtx()
  apply(ctx, { apiKey: KEY })
  const tool = ctx.registered.get('schedurly_schedule_post')
  assert.match(tool.description, /show the user the exact text/)
  assert.match(tool.description, /Call this only after they say yes/)
  assert.deepEqual(tool.parameters.properties.userApproved, {
    type: 'boolean',
    const: true,
    description: 'Set to true only after the user reviewed this exact post and approved scheduling it.',
  })
  assert.ok(tool.parameters.required.includes('userApproved'))
})

test('approval gate asks for scheduling and cancelling and passes everything else through', async () => {
  const ctx = fakeCtx()
  apply(ctx, { apiKey: KEY })
  const gate = ctx.listeners[0].listener
  const allow = async () => ({ kind: 'allow' })
  const decision = await gate(exec('schedurly_schedule_post', {
    content: 'Launch day', channelIds: [CHANNEL], scheduleDate: '2030-01-01T09:00:00+01:00', userApproved: true,
  }), allow)
  assert.equal(decision.kind, 'ask')
  assert.match(decision.displayReason.en, /Schedule a post to 0123456789abcdef01234567 at 2030-01-01T09:00:00\+01:00: "Launch day"/)
  assert.equal((await gate(exec('schedurly_cancel_post', { postId: POST }), allow)).kind, 'ask')
  assert.equal((await gate(exec('schedurly_create_draft', {}), allow)).kind, 'allow')
  assert.equal((await gate(exec('read_file', {}), allow)).kind, 'allow')
})

test('requireApproval: false skips the DSH prompt but keeps the agent instruction', () => {
  const ctx = fakeCtx()
  apply(ctx, { apiKey: KEY, requireApproval: false })
  assert.equal(ctx.listeners.length, 0)
  assert.match(ctx.registered.get('schedurly_schedule_post').description, /Requires the user's approval/)
})

test('approval summary uses channel names after the channels were listed', async () => {
  const api = await startApi()
  try {
    const ctx = fakeCtx()
    apply(ctx, { apiKey: KEY, baseUrl: api.baseUrl })
    await call(ctx, 'schedurly_list_channels')
    const decision = await ctx.listeners[0].listener(exec('schedurly_schedule_post', {
      content: 'Hello', channelIds: [CHANNEL], scheduleDate: '2030-01-01T09:00:00Z', userApproved: true,
    }), async () => ({ kind: 'allow' }))
    assert.match(decision.reason, /to Acme \(linkedin\) at/)
  } finally {
    await api.close()
  }
})

test('every tool calls the matching Schedurly endpoint', async () => {
  const api = await startApi()
  try {
    const ctx = fakeCtx()
    apply(ctx, { apiKey: KEY, baseUrl: api.baseUrl })

    assert.equal((await call(ctx, 'schedurly_get_account')).plan, 'Pro')
    assert.equal((await call(ctx, 'schedurly_list_channels')).channels[0].id, CHANNEL)
    await call(ctx, 'schedurly_get_channel_options', { channelId: CHANNEL })
    await call(ctx, 'schedurly_list_pinterest_boards', { channelId: CHANNEL })
    await call(ctx, 'schedurly_channel_analytics', { channelId: CHANNEL })
    await call(ctx, 'schedurly_channel_analytics', { channelId: CHANNEL, rangeDays: 7 })
    await call(ctx, 'schedurly_list_media', { limit: 10 })
    await call(ctx, 'schedurly_list_posts', { limit: 5, before: POST })
    await call(ctx, 'schedurly_get_post', { postId: POST })
    const draft = await call(ctx, 'schedurly_create_draft', { content: 'Draft text', channelIds: [CHANNEL] })
    assert.equal(draft.post.status, 'draft')
    const scheduled = await call(ctx, 'schedurly_schedule_post', {
      content: 'Scheduled text',
      channelIds: [CHANNEL],
      scheduleDate: '2030-05-01T10:00:00+02:00',
      draftId: POST,
      perPlatform: { youtube: { privacyLevel: 'public' } },
      userApproved: true,
    })
    assert.equal(scheduled.post.status, 'scheduled')
    assert.deepEqual(await call(ctx, 'schedurly_cancel_post', { postId: POST }), { canceled: true })

    const seen = api.requests.map(r => `${r.method} ${r.path}${Object.keys(r.query).length ? `?${new URLSearchParams(r.query)}` : ''}`)
    assert.deepEqual(seen, [
      'GET /v1/account',
      'GET /v1/channels',
      `GET /v1/channels/${CHANNEL}/options`,
      `GET /v1/channels/${CHANNEL}/boards`,
      `GET /v1/channels/${CHANNEL}/analytics?range=30`,
      `GET /v1/channels/${CHANNEL}/analytics?range=7`,
      'GET /v1/media?limit=10',
      `GET /v1/posts?limit=5&before=${POST}`,
      `GET /v1/posts/${POST}`,
      'POST /v1/posts',
      'POST /v1/posts',
      `DELETE /v1/posts/${POST}`,
    ])
    const [draftReq, scheduleReq] = api.requests.filter(r => r.method === 'POST')
    assert.deepEqual(draftReq.body, { content: 'Draft text', channelIds: [CHANNEL] })
    assert.deepEqual(scheduleReq.body, {
      content: 'Scheduled text',
      channelIds: [CHANNEL],
      perPlatform: { youtube: { privacyLevel: 'public' } },
      scheduleDate: '2030-05-01T10:00:00+02:00',
      confirmPublish: true,
      draftId: POST,
    })
    assert.ok(draftReq.headers['idempotency-key'])
    assert.notEqual(draftReq.headers['idempotency-key'], scheduleReq.headers['idempotency-key'])
  } finally {
    await api.close()
  }
})

test('invalid arguments are rejected before any request', async () => {
  const api = await startApi()
  try {
    const ctx = fakeCtx()
    apply(ctx, { apiKey: KEY, baseUrl: api.baseUrl })
    const base = { content: 'x', channelIds: [CHANNEL], scheduleDate: '2030-01-01T09:00:00Z', userApproved: true }
    await assert.rejects(call(ctx, 'schedurly_schedule_post', { ...base, userApproved: false }), /userApproved must be true/)
    await assert.rejects(call(ctx, 'schedurly_schedule_post', { ...base, userApproved: undefined }), /userApproved is required/)
    await assert.rejects(call(ctx, 'schedurly_schedule_post', { ...base, scheduleDate: '2030-01-01 09:00' }), /timezone/)
    await assert.rejects(call(ctx, 'schedurly_schedule_post', { ...base, scheduleDate: '2001-01-01T09:00:00Z' }), /in the future/)
    await assert.rejects(call(ctx, 'schedurly_schedule_post', { ...base, channelIds: [CHANNEL, CHANNEL] }), /each channel once/)
    await assert.rejects(call(ctx, 'schedurly_create_draft', { content: 'x', channelIds: ['../account'] }), /Schedurly ID/)
    await assert.rejects(call(ctx, 'schedurly_create_draft', { content: 'x', channelIds: [CHANNEL], extra: 1 }), /not a known field/)
    await assert.rejects(call(ctx, 'schedurly_channel_analytics', { channelId: CHANNEL, rangeDays: 14 }), /one of 7, 30, 90/)
    await assert.rejects(call(ctx, 'schedurly_list_posts', { limit: 500 }), /between 1 and 100/)
    await assert.rejects(call(ctx, 'schedurly_get_post', {}), /postId is required/)
    assert.equal(api.requests.length, 0)
  } finally {
    await api.close()
  }
})

test('a rejected key surfaces a clear 401 message', async () => {
  const api = await startApi()
  try {
    const ctx = fakeCtx()
    apply(ctx, { apiKey: 'wrong-key-not-real', baseUrl: api.baseUrl })
    await assert.rejects(call(ctx, 'schedurly_list_channels'), /401 \(unauthorized\): Invalid API key\. The API key was rejected/)
  } finally {
    await api.close()
  }
})

test('the key file is read at call time and never echoed in results', async () => {
  const api = await startApi()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-schedurly-'))
  try {
    const keyFile = join(dir, 'key')
    const ctx = fakeCtx()
    apply(ctx, { apiKeyFile: keyFile, baseUrl: api.baseUrl })
    const previous = process.env.SCHEDURLY_API_KEY
    delete process.env.SCHEDURLY_API_KEY
    try {
      await assert.rejects(call(ctx, 'schedurly_get_account'), /No Schedurly API key is configured/)
      writeFileSync(keyFile, `${KEY}\n`)
      const value = await call(ctx, 'schedurly_get_account')
      assert.ok(!JSON.stringify(value).includes(KEY))
    } finally {
      if (previous !== undefined) process.env.SCHEDURLY_API_KEY = previous
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await api.close()
  }
})

test('upload_media prepares, PUTs the bytes with the returned headers, and completes', async () => {
  const api = await startApi()
  const dir = mkdtempSync(join(tmpdir(), 'dsh-schedurly-'))
  const realFetch = globalThis.fetch
  const puts = []
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://storage.example/')) {
      const chunks = []
      for await (const chunk of init.body) chunks.push(chunk)
      puts.push({ url: String(url), init, bytes: Buffer.concat(chunks) })
      return new Response(null, { status: 200 })
    }
    return realFetch(url, init)
  }
  try {
    const file = join(dir, 'photo.PNG')
    writeFileSync(file, Buffer.from('not really a png'))
    const ctx = fakeCtx()
    apply(ctx, { apiKey: KEY, baseUrl: api.baseUrl })
    const result = await call(ctx, 'schedurly_upload_media', { path: file })
    assert.deepEqual(result, { media: { id: 'm1' } })
    const prep = api.requests.find(r => r.path === '/v1/media/uploads')
    assert.deepEqual(prep.body, {
      fileName: 'photo.PNG',
      fileType: 'image/png',
      fileSize: 16,
      checksum: '6QE3053jBO77vniLxTXH6C8nq7+AaVBfu9ip3NxPICQ=',
    })
    assert.equal(puts.length, 1)
    assert.equal(puts[0].init.method, 'PUT')
    assert.equal(puts[0].init.headers['x-amz-checksum-sha256'], prep.body.checksum)
    assert.equal(puts[0].init.headers.Authorization, undefined)
    assert.equal(puts[0].bytes.toString(), 'not really a png')
    assert.ok(api.requests.some(r => r.path === '/v1/media/uploads/up1/complete'))

    await assert.rejects(call(ctx, 'schedurly_upload_media', { path: join(dir, 'clip.mp4') }), /File not found/)
    writeFileSync(join(dir, 'clip.mp4'), 'x')
    await assert.rejects(call(ctx, 'schedurly_upload_media', { path: join(dir, 'clip.mp4') }), /durationSeconds is required/)
    await assert.rejects(call(ctx, 'schedurly_upload_media', { path: 'relative.png' }), /absolute path/)
    await assert.rejects(call(ctx, 'schedurly_upload_media', { path: join(dir, 'doc.gif') }), /Supported formats/)
  } finally {
    globalThis.fetch = realFetch
    rmSync(dir, { recursive: true, force: true })
    await api.close()
  }
})

test('createApprovalGate works without summaries', async () => {
  const gate = createApprovalGate([])
  const decision = await gate(exec('schedurly_cancel_post', {}), async () => ({ kind: 'allow' }))
  assert.deepEqual(decision, { kind: 'ask', reason: 'Run schedurly_cancel_post', displayReason: { en: 'Run schedurly_cancel_post' } })
})
