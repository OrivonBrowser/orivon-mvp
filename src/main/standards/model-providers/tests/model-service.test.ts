import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NewBuiltIn } from '../../../../integrations/registry-edit.js'
import { createFakeKeyring } from '../../../passwords/dev-password-storage.js'
import type { CodeProvider } from '../../standard-router.js'
import { createCallLedger } from '../call-ledger.js'
import type { NewConnection } from '../connection.js'
import { createConnectionStore } from '../connection-store.js'
import { createCredentialVault } from '../credential-vault.js'
import type { CredentialVault } from '../credential-vault.js'
import { createModelHealth } from '../model-health.js'
import { createModelService } from '../model-service.js'
import type { ModelPlaces } from '../model-service.js'
import { NOW, fakeRunner } from './provider-support.js'

const KEY = 'sk-service-key-0123456789'
const HOSTED: NewConnection = { kind: 'openai-compatible', name: 'My service', baseUrl: 'https://api.example.test/v1', billing: 'per-request', models: [{ id: 'small', name: 'Small', contextTokens: 8192, outputTokens: 1024, tools: true, images: false }] }
const HOME: NewConnection = { ...HOSTED, name: 'Home server', baseUrl: 'http://127.0.0.1:11434/v1', billing: 'none' }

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

function rig (over: { vault?: (real: CredentialVault) => CredentialVault, dir?: string } = {}): Rig {
  const dir = over.dir ?? mkdtempSync(join(tmpdir(), 'orivon-model-service-'))
  const real = createCredentialVault({ path: join(dir, 'credentials.json'), storage: createFakeKeyring() })
  const vault = over.vault?.(real) ?? real
  const store = createConnectionStore({ path: join(dir, 'connections.json'), now: () => NOW })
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
  const service = createModelService({ store, vault, ledger, health, runner, places, fetchFor: () => globalThis.fetch, partiesOf: () => ({ caller: 'https://bisq.eth' }), now: () => NOW })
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
    r.health.failed(id, 'usage-limit')
    const [status] = r.service.statuses()
    expect(status).toEqual({ kind: 'openai-compatible', billing: 'per-request', local: false, state: 'usage-limit', reason: 'usage-limit', calls: 3, outcomes: { end: 2, 'usage-limit': 1 }, inputTokens: 30, outputTokens: 9 })
    const text = JSON.stringify(r.service.statuses())
    for (const secret of [KEY, 'My service', 'api.example.test', 'small', id, 'bisq.eth']) expect(text).not.toContain(secret)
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
