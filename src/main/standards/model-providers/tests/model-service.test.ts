import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewBuiltIn } from '../../../../integrations/registry-edit.js'
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import type { CodeProvider } from '../../standard-router.js'
import { createCallLedger } from '../call-ledger.js'
import type { LedgerEntry } from '../call-ledger.js'
import { CONNECTION_KINDS } from '../connection-kinds.js'
import { createConnectionStore } from '../connection-store.js'
import { createCredentialVault } from '../../../keyring/credential-vault.js'
import type { CredentialVault } from '../../../keyring/credential-vault.js'
import { createModelHealth } from '../model-health.js'
import { FAILURE_WORDS } from '../failure-kinds.js'
import type { Fetch } from '../guarded-fetch.js'
import { REFRESH_MS, RETRY_MS, createModelService } from '../model-service.js'
import type { ConnectionRequest, ModelPlaces } from '../model-service.js'
import { createThinkingStore } from '../thinking-store.js'
import type { ThinkingStore } from '../thinking-store.js'
import { CONNECTION, NOW, build, context, fakeRunner, read } from './provider-support.js'

const KEY = 'sk-service-key-0123456789'
const HOSTED: ConnectionRequest = { kind: 'openai-compatible', name: 'My service', baseUrl: 'https://api.example.test/v1' }
const HOME: ConnectionRequest = { kind: 'openai-compatible', name: 'Home server', baseUrl: 'http://127.0.0.1:11434/v1' }

const openaiList = (...ids: string[]): unknown => ({ object: 'list', data: ids.map((id) => ({ id, object: 'model', created: 1, owned_by: 'x' })) })

/** A service that answers each request with `answer()` and remembers the address and the headers of each. */
function serving (answer: () => Response | Promise<Response> = () => new Response(JSON.stringify(openaiList('small')), { status: 200 })): { fetch: Fetch, urls: string[], headers: Array<Record<string, string>> } {
  const urls: string[] = []
  const headers: Array<Record<string, string>> = []
  return { urls, headers, fetch: async (url, init) => { urls.push(url); headers.push(init?.headers as Record<string, string>); return await answer() } }
}
const refused = (status: number, body: string) => () => new Response(body, { status })

interface Rig {
  readonly service: ReturnType<typeof createModelService>
  readonly dir: string
  readonly vault: CredentialVault
  readonly ledger: ReturnType<typeof createCallLedger>
  readonly health: ReturnType<typeof createModelHealth>
  readonly runner: ReturnType<typeof fakeRunner>
  readonly providers: Map<string, CodeProvider>
  readonly rows: Map<string, NewBuiltIn>
  readonly bound: Map<string, string>
}

function rig (over: { vault?: (real: CredentialVault) => CredentialVault, dir?: string, fetch?: Fetch, privateSession?: boolean, now?: () => number, thinking?: ThinkingStore } = {}): Rig {
  const dir = over.dir ?? mkdtempSync(join(tmpdir(), 'orivon-model-service-'))
  const real = createCredentialVault({ path: join(dir, 'credentials.json'), storage: createFakeKeyring() })
  const vault = over.vault?.(real) ?? real
  const now = over.now ?? (() => NOW)
  const store = createConnectionStore({ path: join(dir, 'connections.json'), now, ...(over.privateSession === true ? { privateSession: true } : {}) })
  const ledger = createCallLedger({ now: () => NOW })
  const health = createModelHealth(() => NOW)
  const runner = fakeRunner()
  const providers = new Map<string, CodeProvider>()
  const rows = new Map<string, NewBuiltIn>()
  const bound = new Map<string, string>()
  const places: ModelPlaces = {
    addProvider: (provider) => { providers.set(provider.id, provider) },
    removeProvider: (id) => { providers.delete(id) },
    bind: (rowId, providerId) => { bound.set(rowId, providerId); return () => { bound.delete(rowId) } },
    seedRows: (made) => { for (const row of made) rows.set(row.id, row) },
    retireRows: (ids) => { for (const id of ids) rows.delete(id) }
  }
  const service = createModelService({ store, vault, ledger, health, runner, places, fetchFor: () => over.fetch ?? serving().fetch, partiesOf: () => ({ caller: 'https://bisq.eth' }), now, ...(over.thinking === undefined ? {} : { thinking: over.thinking }) })
  return { service, dir, vault: real, ledger, health, runner, providers, rows, bound }
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })

describe('adding a connection', () => {
  it('keeps the description in one file and the key in another, as ciphertext', async () => {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    expect(added.ok).toBe(true)
    const descriptions = readFileSync(join(r.dir, 'connections.json'), 'utf8')
    expect(descriptions).toContain('My service')
    expect(descriptions).not.toContain(KEY)
    expect(readFileSync(join(r.dir, 'credentials.json'), 'utf8')).not.toContain(KEY)
    expect(JSON.stringify(added)).not.toContain(KEY)
  })

  it('makes its provider, binds it to its row and puts the row in the registry as a built-in of LLM_0_1', async () => {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    const id = added.connection.id
    expect(r.providers.get(id)).toMatchObject({ id, codes: ['LLM_0_1'], billing: 'per-request', where: 'the service you connected' })
    expect(r.bound.get(`builtin:${id}`)).toBe(id)
    expect(r.rows.get(`builtin:${id}`)).toMatchObject({ builtIn: true, type: 'network-node', key: 'LLM_0_1', provides: ['LLM_0_1'], name: 'My service' })
  })

  it('asks a hosted service for a key and a server of this computer for none', async () => {
    const r = rig()
    expect(await r.service.add(HOSTED, undefined)).toEqual({ ok: false, reason: 'no-key' })
    expect(await r.service.add(HOSTED, '')).toEqual({ ok: false, reason: 'no-key' })
    expect(r.service.connections()).toEqual([])
    const home = await r.service.add(HOME, undefined)
    expect(home).toMatchObject({ ok: true, connection: { local: true, state: 'connected' } })
  })

  it('refuses a description that is wrong, and more connections than are kept', async () => {
    const r = rig()
    expect(await r.service.add({ ...HOSTED, baseUrl: 'http://api.example.test/v1' }, KEY)).toEqual({ ok: false, reason: 'invalid' })
    for (let count = 0; count < 16; count += 1) expect(await r.service.add(HOSTED, KEY)).toMatchObject({ ok: true })
    expect(await r.service.add(HOSTED, KEY)).toEqual({ ok: false, reason: 'too-many' })
    expect(r.service.connections()).toHaveLength(16)
  })

  it('takes the connection back, leaving nothing, when the key could not be kept', async () => {
    const r = rig({ vault: (real) => ({ ...real, put: async () => await Promise.resolve(false) }) })
    expect(await r.service.add(HOSTED, KEY)).toEqual({ ok: false, reason: 'not-kept' })
    expect(r.service.connections()).toEqual([])
    expect([...r.providers.keys(), ...r.rows.keys(), ...r.bound.keys()]).toEqual([])
    expect(readFileSync(join(r.dir, 'connections.json'), 'utf8')).not.toContain('My service')
  })
})

describe('starting', () => {
  it('makes the provider and the row of every connection the profile kept', async () => {
    const first = rig()
    const added = await first.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    const second = rig({ dir: first.dir })
    expect(second.providers.size).toBe(0)
    second.service.start()
    expect([...second.providers.keys()]).toEqual([added.connection.id])
    expect([...second.rows.keys()]).toEqual([`builtin:${added.connection.id}`])
    expect(second.bound.get(`builtin:${added.connection.id}`)).toBe(added.connection.id)
    expect(await second.vault.get(added.connection.id)).toBe(KEY)
  })

  it('says a hosted connection whose key is gone needs signing in, and a server of this computer needs none', async () => {
    const first = rig()
    const hosted = await first.service.add(HOSTED, KEY)
    await first.service.add(HOME, undefined)
    if (!hosted.ok) throw new Error('refused')
    await first.vault.remove(hosted.connection.id)
    expect(first.service.connections().map((view) => [view.name, view.state, view.reason])).toEqual([['My service', 'needs-sign-in', 'auth'], ['Home server', 'connected', '']])
  })
})

describe('removing a connection', () => {
  async function withOne (): Promise<{ r: Rig, id: string }> {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    r.ledger.record({ at: NOW, caller: 'https://bisq.eth', provider: added.connection.id, model: 'small', destination: 'https://api.example.test', inputTokens: 5, outputTokens: 2, outcome: 'end' })
    r.health.failed(added.connection.id, 'rate-limit')
    return { r, id: added.connection.id }
  }

  it('deletes the key, the description, the row, the provider, the health and the call record', async () => {
    const { r, id } = await withOne()
    expect(await r.service.remove(id)).toBe(true)
    expect(r.vault.has(id)).toBe(false)
    expect(readFileSync(join(r.dir, 'credentials.json'), 'utf8')).not.toContain(id)
    expect(readFileSync(join(r.dir, 'connections.json'), 'utf8')).not.toContain(id)
    expect([...r.providers.keys(), ...r.rows.keys(), ...r.bound.keys()]).toEqual([])
    expect(r.health.conditionOf(id)).toBeUndefined()
    expect(r.ledger.entries()).toEqual([])
    expect(r.runner.providers()).not.toContain(id)
  })

  it('forgets the thinking its models signed, and only its own', async () => {
    const thinking = createThinkingStore()
    const r = rig({ thinking })
    const first = await r.service.add(HOSTED, KEY)
    const second = await r.service.add(HOME, undefined)
    if (!first.ok || !second.ok) throw new Error('the connections were not made')
    const turn = { hash: 'one', bytes: 10, content: [{ type: 'text', text: 'one' }] } as const
    for (const { id } of [first.connection, second.connection]) thinking.scope({ connection: id, model: 'small', conversation: 'c', key: KEY }).keep(turn)
    expect(await r.service.remove(first.connection.id)).toBe(true)
    expect(thinking.scope({ connection: first.connection.id, model: 'small', conversation: 'c', key: KEY }).find('one')).toBeUndefined()
    expect(thinking.scope({ connection: second.connection.id, model: 'small', conversation: 'c', key: KEY }).find('one')).toBeDefined()
  })

  it('is false for a connection that is not there', async () => {
    const { r } = await withOne()
    expect(await r.service.remove('model-ffffffffffff')).toBe(false)
  })

  it('leaves the connection listed, with its key, when the key could not be taken off the disk', async () => {
    const r = rig({ vault: (real) => ({ ...real, remove: async () => { throw new Error('disk') } }) })
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    expect(await r.service.remove(added.connection.id)).toBe(false)
    expect(r.service.connections()).toHaveLength(1)
    expect(r.providers.has(added.connection.id)).toBe(true)
    expect(existsSync(join(r.dir, 'connections.json'))).toBe(true)
  })
})

describe('what a report may say', () => {
  it('counts calls by how they ended and names no connection, address, key or model', async () => {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    const id = added.connection.id
    for (const outcome of ['end', 'end', 'usage-limit'] as const) r.ledger.record({ at: NOW, caller: 'https://bisq.eth', provider: id, model: 'small', destination: 'https://api.example.test', inputTokens: 10, outputTokens: 3, outcome })
    r.ledger.record({ at: NOW, caller: 'integration:https://bisq.eth#assistant', provider: id, model: 'small', destination: 'https://api.example.test', inputTokens: 10, outputTokens: 3, outcome: 'end' })
    r.health.failed(id, 'usage-limit')
    const [status] = r.service.statuses()
    expect(status).toEqual({ kind: 'openai-compatible', billing: 'per-request', local: false, models: 1, state: 'usage-limit', reason: 'usage-limit', calls: 4, outcomes: { end: 3, 'usage-limit': 1 }, siteCalls: { end: 2, 'usage-limit': 1 }, inputTokens: 40, outputTokens: 12, choice: { model: 'none', effort: 'default' } })
    const text = JSON.stringify(r.service.statuses())
    for (const secret of [KEY, 'My service', 'api.example.test', 'small', id, 'bisq.eth']) expect(text).not.toContain(secret)
  })
})

describe('what a report says of the thinking given back', () => {
  const CLAUDE_LIST = { data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude' }] }
  const call = (provider: string, over: Partial<LedgerEntry>): LedgerEntry => ({ at: NOW, caller: 'integration:https://bisq.eth#assistant', provider, model: 'claude-sonnet-5-5', destination: 'https://api.anthropic.com', inputTokens: 10, outputTokens: 3, outcome: 'end', ...over })

  it('counts, for a connection on the Messages route, the calls that gave thinking back and the turns, by how each call ended, and what is kept for it', async () => {
    const thinking = createThinkingStore()
    const r = rig({ thinking, fetch: serving(() => new Response(JSON.stringify(CLAUDE_LIST), { status: 200 })).fetch })
    const claude = await r.service.add({ kind: 'anthropic', name: 'Claude' }, KEY)
    const home = await r.service.add(HOME, undefined)
    if (!claude.ok || !home.ok) throw new Error('the connections were not made')
    const id = claude.connection.id
    for (const entry of [call(id, { thinkingGiven: 3 }), call(id, {}), call(id, { outcome: 'usage-limit', thinkingGiven: 2 }), call(id, { outcome: 'usage-limit', thinkingGiven: 5 }), call(id, { outcome: 'auth' })]) r.ledger.record(entry)
    r.ledger.record(call(home.connection.id, { thinkingGiven: 9 }))
    thinking.scope({ connection: id, model: 'claude-sonnet-5-5', conversation: 'a-key-of-a-conversation', key: KEY }).keep({ hash: 'a-hash-of-a-turn', bytes: 40, content: [{ type: 'thinking', thinking: 'what the model weighed', thinkingSignature: 'a-signature' }, { type: 'text', text: 'its words' }] })
    thinking.scope({ connection: home.connection.id, model: 'small', conversation: 'c', key: KEY }).keep({ hash: 'other', bytes: 7, content: [{ type: 'text', text: 'x' }] })
    const [statusOfClaude, statusOfHome] = r.service.statuses()
    expect(statusOfClaude?.thinking).toEqual({
      given: { end: { calls: 1, turns: 3 }, 'usage-limit': { calls: 2, turns: 7 }, auth: { calls: 0, turns: 0 } },
      held: { conversations: 1, turns: 1, bytes: 40 }
    })
    expect(statusOfHome, 'a connection on another route has nothing to say of it').not.toHaveProperty('thinking')
    expect(JSON.stringify(r.service.statuses()), 'counts only').not.toMatch(/weighed|its words|a-signature|a-hash-of-a-turn|a-key-of-a-conversation/)
  })

  it('says nothing was given for each outcome of a connection that gave none, and nothing is kept for it', async () => {
    const r = rig({ fetch: serving(() => new Response(JSON.stringify(CLAUDE_LIST), { status: 200 })).fetch })
    const claude = await r.service.add({ kind: 'anthropic', name: 'Claude' }, KEY)
    if (!claude.ok) throw new Error('the connection was not made')
    r.ledger.record(call(claude.connection.id, { outcome: 'usage-limit' }))
    expect(r.service.statuses()[0]?.thinking).toEqual({ given: { 'usage-limit': { calls: 0, turns: 0 } }, held: { conversations: 0, turns: 0, bytes: 0 } })
  })
})

describe('what the registry and the pages are told', () => {
  it('reads the condition of a connection by the id of its row, and a hosted one with no key as waiting for a key', async () => {
    const r = rig()
    const hosted = await r.service.add(HOSTED, KEY)
    const home = await r.service.add(HOME, undefined)
    if (!hosted.ok || !home.ok) throw new Error('refused')
    const row = (id: string): string => `builtin:${id}`
    expect(r.service.conditionOf(row(hosted.connection.id))).toBeUndefined()
    r.health.failed(hosted.connection.id, 'usage-limit')
    expect(r.service.conditionOf(row(hosted.connection.id))).toMatchObject({ state: 'usage-limit', strikes: 1 })
    await r.vault.remove(hosted.connection.id)
    expect(r.service.conditionOf(row(hosted.connection.id))).toMatchObject({ state: 'needs-sign-in' })
    expect(r.service.conditionOf(row(home.connection.id)), 'a server of this computer needs no key').toBeUndefined()
    expect(r.service.conditionOf('builtin:ens')).toBeUndefined()
  })

  it('tells a listener when a connection is added or removed and when one fails or answers again', async () => {
    const r = rig()
    let heard = 0
    r.service.onChange(() => { heard += 1 })
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    expect(heard).toBe(1)
    r.health.failed(added.connection.id, 'rate-limit')
    r.health.answered(added.connection.id)
    expect(heard).toBe(3)
    await r.service.remove(added.connection.id)
    expect(heard).toBe(4)
  })
})

describe('checking a connection before keeping it', () => {
  it('asks the service for its models first, and keeps the connection, its models and then its key only when that works', async () => {
    const order: string[] = []
    const asked = serving(() => { order.push('list'); return new Response(JSON.stringify(openaiList('small', 'large')), { status: 200 }) })
    const r = rig({ fetch: asked.fetch, vault: (real) => ({ ...real, put: async (id, key) => { order.push('key'); return await real.put(id, key) } }) })
    const added = await r.service.add(HOSTED, ` ${KEY}\n`)
    expect(added).toMatchObject({ ok: true, connection: { models: [{ id: 'small' }, { id: 'large' }], state: 'connected' } })
    expect(order, 'the list came before the key was kept').toEqual(['list', 'key'])
    expect(asked.urls).toEqual(['https://api.example.test/v1/models'])
    expect(asked.headers[0]).toMatchObject({ authorization: `Bearer ${KEY}` })
    expect(await r.vault.get((added as { connection: { id: string } }).connection.id), 'the key was trimmed').toBe(KEY)
  })

  it.each([
    ['a key the service refuses', refused(401, '{"error":{"message":"Incorrect API key provided","code":"invalid_api_key"}}'), 'auth'],
    ['a balance that is spent', refused(402, '{"error":{"message":"Insufficient credits"}}'), 'usage-limit'],
    ['an address with no list', refused(404, '{"error":"not found"}'), 'connection'],
    ['a service that is busy', refused(429, '{"error":{"code":"rate_limit_exceeded"}}'), 'rate-limit'],
    ['an answer that is not a list', () => new Response('<html></html>', { status: 200 }), 'rejected']
  ] as const)('refuses %s at once, in the failure kind\'s words, and keeps nothing', async (_name, answer, failure) => {
    const asked = serving(answer)
    const r = rig({ fetch: asked.fetch })
    expect(await r.service.add(HOSTED, KEY)).toEqual({ ok: false, reason: 'check-failed', failure, words: FAILURE_WORDS[failure] })
    expect(asked.urls).toHaveLength(1)
    expect(asked.urls[0]).not.toContain(KEY)
    expect(r.service.connections()).toEqual([])
    expect([...r.providers.keys(), ...r.rows.keys(), ...r.bound.keys()]).toEqual([])
    expect(r.vault.has('model-000000000000')).toBe(false)
    expect(existsSync(join(r.dir, 'credentials.json')) ? readFileSync(join(r.dir, 'credentials.json'), 'utf8') : '').not.toContain(KEY)
    expect(existsSync(join(r.dir, 'connections.json'))).toBe(false)
  })

  it('refuses a server that is not there', async () => {
    const r = rig({ fetch: async () => { throw new Error('connect ECONNREFUSED 127.0.0.1:11434') } })
    expect(await r.service.add({ kind: 'ollama', name: 'Mine' }, undefined)).toMatchObject({ ok: false, reason: 'check-failed', failure: 'connection' })
  })

  it('refuses a plan\'s sign-in token for Anthropic before any request, and says why', async () => {
    const asked = serving()
    const r = rig({ fetch: asked.fetch })
    expect(await r.service.add({ kind: 'anthropic', name: 'Claude' }, 'sk-ant-oat01-0123456789')).toMatchObject({ ok: false, reason: 'bad-key', words: expect.stringContaining('sign-in token') })
    expect(asked.urls).toEqual([])
  })

  it('keeps the person\'s choice among the service\'s models when they chose', async () => {
    const r = rig({ fetch: serving(() => new Response(JSON.stringify(openaiList('a', 'b', 'c')), { status: 200 })).fetch })
    const added = await r.service.add({ ...HOSTED, modelIds: ['b'] }, KEY)
    expect(added).toMatchObject({ ok: true, connection: { models: [{ id: 'b' }] } })
  })
})

describe('the kinds of service', () => {
  it('reaches a hosted service at its own address, billed per request, and refuses another address for it', async () => {
    const asked = serving(() => new Response(JSON.stringify(openaiList('gpt-4o')), { status: 200 }))
    const r = rig({ fetch: asked.fetch })
    const added = await r.service.add({ kind: 'openai', name: 'OpenAI' }, KEY)
    expect(added).toMatchObject({ ok: true, connection: { kind: 'openai', billing: 'per-request', local: false } })
    expect(asked.urls).toEqual(['https://api.openai.com/v1/models'])
    expect(JSON.parse(readFileSync(join(r.dir, 'connections.json'), 'utf8')).connections[0]).toMatchObject({ kind: 'openai', baseUrl: 'https://api.openai.com/v1', billing: 'per-request' })
    expect(await r.service.add({ kind: 'openai', name: 'OpenAI', baseUrl: 'https://api.example.test/v1' }, KEY)).toEqual({ ok: false, reason: 'invalid' })
    expect(await r.service.add({ kind: 'openai', name: 'OpenAI' }, undefined)).toEqual({ ok: false, reason: 'no-key' })
  })

  it('makes an Ollama server a connection of the person\'s own, billed nothing and asked no key', async () => {
    const asked = serving(() => new Response(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }), { status: 200 }))
    const r = rig({ fetch: asked.fetch })
    const added = await r.service.add({ kind: 'ollama', name: 'Ollama' }, undefined)
    expect(added).toMatchObject({ ok: true, connection: { kind: 'ollama', billing: 'none', local: true } })
    expect(asked.urls[0]).toBe('http://127.0.0.1:11434/api/tags')
    expect(asked.headers[0]?.authorization).toBeUndefined()
  })

  it('refuses a name that is empty or too long and a kind it does not speak', async () => {
    const r = rig()
    expect(await r.service.add({ ...HOSTED, name: ' ' }, KEY)).toEqual({ ok: false, reason: 'invalid' })
    expect(await r.service.add({ ...HOSTED, name: 'x'.repeat(81) }, KEY)).toEqual({ ok: false, reason: 'invalid' })
    expect(await r.service.add({ ...HOSTED, kind: 'bard' as never }, KEY)).toEqual({ ok: false, reason: 'invalid' })
  })

  // The ChatGPT plan has no key and no model list to ask for; the same property for it is proven in plan-provider.test.ts.
  it.each(CONNECTION_KINDS.filter((kind) => kind !== 'chatgpt-plan'))('hands the library for %s only the guarded fetch, which makes no request to another address', async (kind) => {
    const runner = fakeRunner()
    const attempted: string[] = []
    runner.script = (call) => (async function * () {
      await call.fetch('https://evil.example.test/v1/chat').catch((error: Error) => { attempted.push(error.message) })
      yield { type: 'done', reason: 'stop', message: { stopReason: 'stop', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 } } }
    })()
    const made = await build({ connection: { ...CONNECTION, kind, ...(kind === 'ollama' ? { billing: 'none' as const } : {}) }, runner })
    await read(await made.provider.call('LLM_0_1', 'respond', [{ input: [{ role: 'user', parts: [{ type: 'text', text: 'x' }] }] }], context()))
    expect(attempted).toEqual(['a model request is only made to the address of its connection'])
  })
})

describe('keeping the lists of models current', () => {
  async function connected (extra: Parameters<typeof rig>[0] = {}) {
    let clock = NOW
    let answer: () => Response | Promise<Response> = () => new Response(JSON.stringify(openaiList('small')), { status: 200 })
    const asked = serving(() => answer())
    const r = rig({ fetch: asked.fetch, now: () => clock, ...extra })
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    r.service.start()
    return { r, id: added.connection.id, asked, at: (time: number) => { clock = time }, says: (next: () => Response | Promise<Response>) => { answer = next } }
  }

  it('lists the models again, and the provider and the pages see the new list', async () => {
    const { r, id, says, at } = await connected()
    says(() => new Response(JSON.stringify(openaiList('small', 'brand-new')), { status: 200 }))
    at(NOW + 1000)
    expect(await r.service.refresh(id)).toBe(true)
    expect(r.service.connections()[0]).toMatchObject({ models: [{ id: 'small' }, { id: 'brand-new' }], refreshedAt: NOW + 1000 })
    expect(JSON.parse(readFileSync(join(r.dir, 'connections.json'), 'utf8')).connections[0].models).toHaveLength(2)
    const models = await r.providers.get(id)?.call('LLM_0_1', 'models', [], context())
    expect((models as Array<{ id: string }>).map((model) => model.id)).toEqual(['small', 'brand-new'])
  })

  it('keeps the old list and says nothing against the connection when the service is only down or busy', async () => {
    const { r, id, says } = await connected()
    says(refused(503, 'unavailable'))
    expect(await r.service.refresh(id)).toBe(false)
    says(refused(429, '{"error":{"code":"rate_limit_exceeded"}}'))
    expect(await r.service.refresh(id)).toBe(false)
    expect(r.service.connections()[0]).toMatchObject({ models: [{ id: 'small' }], state: 'connected' })
  })

  it('says the connection needs its key again when the service now refuses it', async () => {
    const { r, id, says } = await connected()
    says(refused(401, '{"error":{"code":"invalid_api_key"}}'))
    expect(await r.service.refresh(id)).toBe(false)
    expect(r.service.connections()[0]).toMatchObject({ state: 'needs-sign-in', reason: 'auth', models: [{ id: 'small' }] })
  })

  it('asks again only when the list is older than the schedule, and not again soon after a list that failed', async () => {
    const { r, asked, at, says } = await connected()
    asked.urls.length = 0
    at(NOW + REFRESH_MS - 1)
    await r.service.refreshDue()
    expect(asked.urls, 'not due yet').toEqual([])
    at(NOW + REFRESH_MS)
    says(refused(503, 'down'))
    await r.service.refreshDue()
    expect(asked.urls).toHaveLength(1)
    at(NOW + REFRESH_MS + RETRY_MS - 1)
    await r.service.refreshDue()
    expect(asked.urls, 'a failed list is not asked for again within the hour').toHaveLength(1)
    at(NOW + REFRESH_MS + RETRY_MS)
    says(() => new Response(JSON.stringify(openaiList('small', 'later')), { status: 200 }))
    await r.service.refreshDue()
    expect(asked.urls).toHaveLength(2)
    expect(r.service.connections()[0]?.models).toHaveLength(2)
  })

  it('makes no request when a call is made: the provider never asks the service for its models', async () => {
    const { r, id, asked } = await connected()
    asked.urls.length = 0
    await r.providers.get(id)?.call('LLM_0_1', 'models', [], context())
    await r.providers.get(id)?.call('LLM_0_1', 'models', [], context())
    expect(asked.urls).toEqual([])
  })
})

describe('what the person chose for a connection', () => {
  const two = (): ReturnType<typeof serving> => serving(() => new Response(JSON.stringify(openaiList('small', 'large')), { status: 200 }))
  async function chosen (over: Parameters<typeof rig>[0] = {}) {
    const r = rig({ fetch: two().fetch, ...over })
    r.runner.levels.set('large', ['low', 'medium', 'high', 'max'])
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    r.service.start()
    const respond = async (request: Record<string, unknown> = {}) => await read(await r.providers.get(added.connection.id)?.call('LLM_0_1', 'respond', [{ input: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }], ...request }], context({ deadlineAt: Date.now() + 30_000 })))
    return { r, id: added.connection.id, respond }
  }

  it('offers each connection its models with the efforts the library says they take, and nothing chosen', async () => {
    const { r, id } = await chosen()
    const view = (await r.service.choices()).get(id)
    expect(view).toMatchObject({ defaultModel: 'small', model: null, effort: null, modelListed: true, effortListed: true })
    expect(view?.models).toEqual([{ id: 'small', name: 'small', description: '', effortLevels: [] }, { id: 'large', name: 'large', description: '', effortLevels: ['low', 'medium', 'high', 'max'] }])
  })

  it('keeps a model the connection lists and an effort that model takes, in the file the connection is kept in, and tells a listener', async () => {
    const { r, id } = await chosen()
    let heard = 0
    r.service.onChange(() => { heard += 1 })
    expect(await r.service.choose(id, { model: 'large', effort: 'max' })).toEqual({ ok: true })
    expect(heard).toBe(1)
    expect(JSON.parse(readFileSync(join(r.dir, 'connections.json'), 'utf8')).connections[0]).toMatchObject({ model: 'large', effort: 'max' })
    expect((await r.service.choices()).get(id)).toMatchObject({ model: 'large', effort: 'max', modelListed: true, effortListed: true })
    expect(JSON.stringify(readFileSync(join(r.dir, 'connections.json'), 'utf8'))).not.toContain(KEY)
  })

  it('refuses what the connection does not list or the model does not take, and keeps what was chosen', async () => {
    const { r, id } = await chosen()
    await r.service.choose(id, { model: 'large', effort: 'high' })
    expect(await r.service.choose(id, { model: 'gone' })).toEqual({ ok: false, reason: 'unknown-model' })
    expect(await r.service.choose(id, { model: 'small', effort: 'high' })).toEqual({ ok: false, reason: 'no-effort' })
    expect(await r.service.choose(id, { effort: 'xhigh' })).toEqual({ ok: false, reason: 'no-effort' })
    expect(await r.service.choose('model-ffffffffffff', { model: 'small' })).toEqual({ ok: false, reason: 'unknown-connection' })
    expect((await r.service.choices()).get(id)).toMatchObject({ model: 'large', effort: 'high' })
  })

  it('returns to the default with null, and drops an effort the next model does not take when the model changes', async () => {
    const { r, id } = await chosen()
    await r.service.choose(id, { model: 'large', effort: 'high' })
    expect(await r.service.choose(id, { model: 'small' })).toEqual({ ok: true })
    expect((await r.service.choices()).get(id)).toMatchObject({ model: 'small', effort: null })
    await r.service.choose(id, { model: 'large', effort: 'low' })
    expect(await r.service.choose(id, { effort: null })).toEqual({ ok: true })
    expect(await r.service.choose(id, { model: null })).toEqual({ ok: true })
    expect((await r.service.choices()).get(id)).toMatchObject({ model: null, effort: null })
    expect(JSON.parse(readFileSync(join(r.dir, 'connections.json'), 'utf8')).connections[0]).not.toHaveProperty('model')
  })

  it('runs a call that names no model with the chosen one, and a call that names a model with that one', async () => {
    const { r, id, respond } = await chosen()
    await respond()
    await r.service.choose(id, { model: 'large' })
    await respond()
    await respond({ model: 'small' })
    expect(r.runner.calls.map((call) => call.entry.id)).toEqual(['small', 'large', 'small'])
  })

  it('asks the library for the chosen effort, and counts the calls by the effort they ran with and those that left it out', async () => {
    const { r, id, respond } = await chosen()
    await r.service.choose(id, { model: 'large', effort: 'high' })
    await respond()
    await respond()
    await respond({ model: 'small' })
    await r.service.choose(id, { effort: null })
    await respond()
    expect(r.runner.calls.map((call) => call.effort)).toEqual(['high', 'high', undefined, undefined])
    expect(r.service.statuses()[0]).toMatchObject({ choice: { model: 'listed', effort: 'default' } })
    // The connection speaks the OpenAI-compatible route, where no effort is chosen: the Messages route's counts are not stated for it.
    expect(r.service.statuses()[0]).not.toHaveProperty('efforts')
  })

  it('does not apply a choice the connection no longer lists, says so, and lets the next change forget it', async () => {
    let answer = (): Response => new Response(JSON.stringify(openaiList('small', 'large')), { status: 200 })
    const asked = serving(() => answer())
    const r = rig({ fetch: asked.fetch })
    r.runner.levels.set('large', ['high'])
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    r.service.start()
    await r.service.choose(added.connection.id, { model: 'large', effort: 'high' })
    answer = () => new Response(JSON.stringify(openaiList('small')), { status: 200 })
    expect(await r.service.refresh(added.connection.id)).toBe(true)
    expect((await r.service.choices()).get(added.connection.id)).toMatchObject({ model: 'large', effort: 'high', modelListed: false })
    const reply = await read(await r.providers.get(added.connection.id)?.call('LLM_0_1', 'respond', [{ input: [{ role: 'user', parts: [{ type: 'text', text: 'hi' }] }] }], context({ deadlineAt: Date.now() + 30_000 })))
    expect(reply.error, 'a call is not refused for it').toBeUndefined()
    expect(r.runner.calls[0]).toMatchObject({ entry: { id: 'small' } })
    expect(r.runner.calls[0]).not.toHaveProperty('effort')
    expect(r.service.statuses()[0]).toMatchObject({ choice: { model: 'not-listed', effort: 'high' } })
    expect(await r.service.choose(added.connection.id, { effort: 'low' }), 'the model that runs now takes no effort').toEqual({ ok: false, reason: 'no-effort' })
    expect(await r.service.choose(added.connection.id, { effort: null })).toEqual({ ok: true })
    expect((await r.service.choices()).get(added.connection.id)).toMatchObject({ model: null, effort: null, modelListed: true })
  })

  it('keeps the choice across a restart, and forgets it with the connection', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-model-choice-'))
    const first = rig({ dir, fetch: two().fetch })
    const added = await first.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    await first.service.choose(added.connection.id, { model: 'large' })
    const second = rig({ dir, fetch: two().fetch })
    expect((await second.service.choices()).get(added.connection.id)).toMatchObject({ model: 'large' })
    expect(await second.service.remove(added.connection.id)).toBe(true)
    expect((await second.service.choices()).size).toBe(0)
  })

  it('keeps the choice in memory alone in a private session', async () => {
    const { r, id } = await chosen({ privateSession: true })
    expect(await r.service.choose(id, { model: 'large' })).toEqual({ ok: true })
    expect(existsSync(join(r.dir, 'connections.json'))).toBe(false)
    expect((await r.service.choices()).get(id)).toMatchObject({ model: 'large' })
  })

  it('states in a report whether a model is chosen and listed and which effort, and never the id of the model', async () => {
    const { r, id } = await chosen()
    expect(r.service.statuses()[0]?.choice).toEqual({ model: 'none', effort: 'default' })
    await r.service.choose(id, { model: 'large', effort: 'max' })
    expect(r.service.statuses()[0]?.choice).toEqual({ model: 'listed', effort: 'max' })
    expect(JSON.stringify(r.service.statuses())).not.toContain('large')
  })
})

describe('a private session', () => {
  it('keeps what it connects in memory: nothing is written to the profile, and a next start has none', async () => {
    const first = rig({ privateSession: true })
    const added = await first.service.add(HOSTED, KEY)
    expect(added.ok).toBe(true)
    expect(existsSync(join(first.dir, 'connections.json'))).toBe(false)
    const second = rig({ dir: first.dir, privateSession: true })
    second.service.start()
    expect(second.service.connections()).toEqual([])
    expect(second.providers.size).toBe(0)
  })
})

describe('what clearing history and a site\'s data does to the call record', () => {
  async function withCalls (): Promise<Rig> {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    const call = (at: number, caller: string): void => r.ledger.record({ at, caller, provider: added.connection.id, model: 'small', destination: 'https://api.example.test', inputTokens: 5, outputTokens: 2, outcome: 'end' })
    call(NOW - 7_200_000, 'https://bisq.eth')
    call(NOW - 60_000, 'https://bisq.eth')
    call(NOW - 30_000, 'integration:https://other.eth#agent')
    return r
  }

  it('forgets the calls of a span of time', async () => {
    const r = await withCalls()
    r.service.forgetCalls(NOW - 3_600_000, NOW)
    expect(r.ledger.entries().map((entry) => entry.at)).toEqual([NOW - 7_200_000])
  })

  it('forgets the calls of a site and of the integrations it offers', async () => {
    const r = await withCalls()
    r.service.forgetCallsOf('https://bisq.eth')
    expect(r.ledger.entries().map((entry) => entry.caller)).toEqual(['integration:https://other.eth#agent'])
    r.service.forgetCallsOf('https://other.eth')
    expect(r.ledger.entries()).toEqual([])
  })
})

describe('what the Models page is told of a connection', () => {
  const entry = (provider: string, at: number, over: Record<string, unknown> = {}) => ({ at, caller: 'https://bisq.eth', provider, model: 'small', destination: 'https://api.example.test', inputTokens: 10, outputTokens: 2, outcome: 'end' as const, ...over })

  it('says since when a connection has been failing, and for a spent plan when it is asked again, which is not when the limit lifts', async () => {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    expect(r.service.connections()[0]).not.toHaveProperty('since')
    r.health.failed(added.connection.id, 'connection')
    expect(r.service.connections()[0]).toMatchObject({ state: 'failing', reason: 'connection', since: NOW })
    expect(r.service.connections()[0]).not.toHaveProperty('retryAt')
    r.health.answered(added.connection.id)
    r.health.failed(added.connection.id, 'usage-limit')
    expect(r.service.connections()[0]).toMatchObject({ state: 'usage-limit', since: NOW, retryAt: NOW + 10 * 60_000 })
  })

  it('counts what each connection answered from a time on', async () => {
    const r = rig()
    r.ledger.record(entry('a', NOW - 5000))
    r.ledger.record(entry('a', NOW))
    r.ledger.record(entry('b', NOW, { inputTokens: 7, outputTokens: 1 }))
    const usage = r.service.usageSince(NOW - 1000)
    expect(usage.get('a')).toEqual({ calls: 1, inputTokens: 10, outputTokens: 2 })
    expect(usage.get('b')).toEqual({ calls: 1, inputTokens: 7, outputTokens: 1 })
    expect(usage.get('c')).toBeUndefined()
  })

  it('tells a listener when a call is recorded or forgotten, until it is removed', async () => {
    const r = rig()
    let heard = 0
    const remove = r.service.onActivity(() => { heard += 1 })
    r.ledger.record(entry('a', NOW))
    r.service.forgetCalls(0, NOW)
    expect(heard).toBe(2)
    remove()
    r.ledger.record(entry('a', NOW))
    expect(heard).toBe(2)
  })

  it('says whether a key outlives this run, as the vault knows it', async () => {
    expect(await rig().service.keysPersist()).toBe(true)
    const memoryOnly = rig({ vault: (real) => ({ ...real, persistent: async () => false }) })
    expect(await memoryOnly.service.keysPersist()).toBe(false)
  })

  it('says a plan can be signed in to only where a tab for the sign-in exists', () => {
    expect(rig().service.canSignIn).toBe(false)
  })

  it.each(['connection', 'timeout', 'rate-limit', 'auth', 'local-address'] as const)('answers again a connection that failed with %s once its list is read', async (reason) => {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    r.health.failed(added.connection.id, reason)
    expect(r.service.connections()[0]).toMatchObject({ state: reason === 'auth' ? 'needs-sign-in' : 'failing' })
    expect(await r.service.refresh(added.connection.id)).toBe(true)
    expect(r.service.connections()[0]).toMatchObject({ state: 'connected', reason: '' })
  })

  it('keeps what a list does not answer for: a model the service does not serve, a request it refused', async () => {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    r.health.failed(added.connection.id, 'rejected')
    await r.service.refresh(added.connection.id)
    expect(r.service.connections()[0]).toMatchObject({ state: 'failing', reason: 'rejected' })
  })

  it('does not call a spent plan answered because its list was read', async () => {
    const r = rig()
    const added = await r.service.add(HOSTED, KEY)
    if (!added.ok) throw new Error('refused')
    r.health.failed(added.connection.id, 'usage-limit')
    await r.service.refresh(added.connection.id)
    expect(r.service.connections()[0]).toMatchObject({ state: 'usage-limit' })
  })
})
