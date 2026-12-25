import { createModelService } from '../service.js'
import { reportLeftKeys } from '../condition.js'
import { keyName } from '../key-store.js'
import { createRemovals } from '../removals.js'
import { startModels } from '../start.js'
import { modelsState } from '../view.js'
import { describe, expect, it, vi } from 'vitest'
import { REFRESH_MS, RETRY_MS } from '../service.js'
import { errors, fakePlan, fakeSecrets, memoryText, model, rig } from './support.js'

const KEY = 'sk-service-key-0123456789'
const HOSTED = { kind: 'openai', name: 'My service', key: KEY } as const
const HOME = { kind: 'ollama', name: 'Home server' } as const

describe('a key that cannot be deleted from this computer', () => {
  it('keeps its connection listed and says so, and both go at the next try', async () => {
    const r = rig()
    await r.service.add(HOSTED)
    const id = r.store.list()[0]?.id as string
    const remove = vi.spyOn(r.kept, 'remove').mockImplementation(() => { throw new Error('read-only disk') })
    expect(await r.service.remove(id)).toMatchObject({ ok: false, reason: 'not-removed' })
    expect(r.store.list().map((each) => each.id)).toEqual([id])
    remove.mockRestore()
    expect(await r.service.remove(id)).toEqual({ ok: true })
    expect([r.store.list(), r.keys.has(id)]).toEqual([[], false])
  })

  it('is said of a sign-in too', async () => {
    const r = rig({ plan: fakePlan({ forget: () => { throw new Error('read-only disk') } }) })
    const id = await r.plan()
    expect(await r.service.remove(id)).toMatchObject({ ok: false, reason: 'not-removed' })
    expect(r.store.get(id)).toBeDefined()
  })
})

describe('adding a connection', () => {
  it('tells the change again once the key is kept, so what was told when the connection was listed, before its key, is not the last word', async () => {
    const r = rig()
    const told: boolean[] = []
    const service = createModelService({ ...r.shared, now: () => 0, changed: () => { told.push(r.store.list().every((connection) => r.keys.has(connection.id))) } })
    expect(await service.add({ kind: 'openai', name: 'A', key: 'sk-proj-abc' })).toEqual({ ok: true })
    expect(told.at(-1)).toBe(true)
  })

  it('checks the service with its model list, then keeps the description and the sealed key', async () => {
    const r = rig()
    expect(await r.service.add(HOSTED)).toEqual({ ok: true })
    expect(r.engine.listed).toEqual([{ key: KEY, baseUrl: 'https://api.openai.com/v1' }])
    const [kept] = r.store.list()
    expect(kept).toMatchObject({ kind: 'openai', billing: 'per-request', models: [expect.objectContaining({ id: 'small' }), expect.anything()] })
    expect([...r.kept.held.values()].join()).not.toContain(KEY)
    expect(await r.keys.get(kept?.id as string)).toBe(KEY)
  })

  it('asks a hosted service for a key and a server of this computer for none', async () => {
    const r = rig()
    expect(await r.service.add({ kind: 'openai', name: 'x' })).toMatchObject({ reason: 'no-key' })
    expect(await r.service.add(HOME)).toEqual({ ok: true })
    expect(r.store.list()).toEqual([expect.objectContaining({ billing: 'none' })])
  })

  it('refuses a plan\'s sign-in token for Anthropic before any request, a server that is not on this computer or a home network, and a sign-in kind', async () => {
    const r = rig()
    expect(await r.service.add({ kind: 'anthropic', name: 'x', key: 'sk-ant-oat01-abc' })).toMatchObject({ reason: 'bad-key' })
    expect(await r.service.add({ kind: 'openai-compatible', name: 'x', key: KEY, baseUrl: 'https://api.example.test/v1' })).toMatchObject({ reason: 'not-local' })
    expect(await r.service.add({ kind: 'chatgpt-plan', name: 'x' })).toMatchObject({ reason: 'invalid' })
    expect(await r.service.add({ ...HOSTED, name: '  ' })).toMatchObject({ reason: 'invalid' })
    expect(r.engine.listed).toEqual([])
  })

  it('keeps nothing when the service does not answer the check or the key cannot be kept', async () => {
    const r = rig()
    r.engine.listing = { ok: false, failure: 'auth' }
    expect(await r.service.add(HOSTED)).toMatchObject({ reason: 'check-failed', words: r.engine.failureWords.auth })
    const broken = rig({ secrets: { ...fakeSecrets(), encrypt: async () => { throw new Error('no keyring') } } })
    expect(await broken.service.add(HOSTED)).toMatchObject({ reason: 'not-kept' })
    expect([r.store.list(), broken.store.list()]).toEqual([[], []])
  })
})

/** Storage that keeps a key and says it could not, and cannot delete one while `stuck`. */
const halfKept = (kept: ReturnType<typeof memoryText>, stuck: () => boolean): ReturnType<typeof memoryText> => ({
  ...kept,
  set: (name, value) => { kept.set(name, value); if (stuck() && name.startsWith('key:')) throw new Error('storage is busy') },
  remove: (name) => { if (stuck() && name.startsWith('key:')) throw new Error('storage is busy'); kept.remove(name) }
})

describe('removing a connection', () => {
  it('keeps the id of a key that could not be deleted, says so, and deletes it at the next start', async () => {
    const kept = memoryText()
    let stuck = true
    // The key is written and then the write reports a failure, so the add is taken back; deleting it fails too.
    const failing = halfKept(kept, () => stuck)
    const r = rig({ kept: failing })
    expect(await r.service.add(HOSTED)).toMatchObject({ reason: 'not-kept' })
    const id = [...kept.held.keys()].find((name) => name.startsWith('key:'))?.slice('key:'.length) ?? ''
    expect([r.store.list(), kept.held.has(keyName(id)), r.removals.count()]).toEqual([[], true, 1])

    stuck = false
    const conditions: Array<[string, string | undefined]> = []
    startModels({ surface: { ...errors, secrets: fakeSecrets(), provide: () => {}, condition: (name: string, words?: string) => { conditions.push([name, words]) } } as unknown as Parameters<typeof startModels>[0]['surface'], engine: r.engine, kept: failing, fetchFor: () => async () => new Response('{}'), channel: { postMessage: () => {}, addEventListener: () => {} } })
    await vi.waitFor(() => { expect(kept.held.has(keyName(id))).toBe(false) })
    expect(createRemovals({ kept, keys: r.keys, listed: () => false }).count()).toBe(0)
    await vi.waitFor(() => { expect(conditions).toContainEqual(['keys-left', undefined]) })
  })

  it('tells the page and the browser while a key is still kept', async () => {
    const kept = memoryText()
    const r = rig({ kept: halfKept(kept, () => true) })
    await r.service.add(HOSTED)
    expect((await modelsState(r.shared, r.service, { status: 'none' })).keysLeft).toBe(1)
    const told: Array<string | undefined> = []
    reportLeftKeys(r.removals.count(), (_name, words) => { told.push(words) })
    expect(told).toEqual([expect.stringContaining('could not be deleted')])
  })

  it('takes the key, the description, the health and the usage with it, and revokes a plan first', async () => {
    const plan = fakePlan()
    const r = rig({ plan })
    const id = await r.add()
    r.health.failed(id, 'auth')
    r.usage.record(id, 'end', { inputTokens: 1, outputTokens: 1 })
    expect(await r.service.remove(id)).toEqual({ ok: true })
    expect([...r.kept.held.keys()]).not.toContain(`key:${id}`)
    expect(r.health.stateOf(id)).toBe('connected')
    expect(r.usage.total(id).calls).toBe(0)
    const planned = await r.plan()
    await r.service.remove(planned)
    expect(plan.revoked).toEqual([planned])
    expect(await r.service.remove('model-ffffffffffff')).toMatchObject({ reason: 'unknown-connection' })
  })

  it('forgets the thinking its models signed and the sign-in of a plan, and only that connection\'s', async () => {
    const forgotten: string[] = []
    const signIns: string[] = []
    const r = rig({ plan: fakePlan({ forget: async (id) => { signIns.push(id) } }) })
    r.engine.forget = (id) => { forgotten.push(id) }
    const gone = await r.add()
    await r.local()
    await r.service.remove(gone)
    expect([forgotten, signIns]).toEqual([[gone], [gone]])
  })
})

describe('the choice', () => {
  it('keeps what the connection lists and the model takes, and refuses what it does not', async () => {
    const r = rig()
    const id = await r.add()
    expect(await r.service.choose(id, { model: 'large', effort: 'high' })).toEqual({ ok: true })
    expect(await r.service.choose(id, { model: 'nope' })).toMatchObject({ reason: 'unknown-model' })
    expect(await r.service.choose(id, { model: 'small', effort: 'high' })).toMatchObject({ reason: 'no-effort' })
    expect(r.store.get(id)).toMatchObject({ model: 'large', effort: 'high' })
  })
})

describe('keeping the lists of models current', () => {
  it('asks again only when a list is old, not soon after a failure, and keeps the old list then', async () => {
    const r = rig()
    const id = await r.add()
    await r.service.refreshDue()
    expect(r.engine.listed).toHaveLength(0)
    r.advance(REFRESH_MS)
    r.engine.listing = { ok: false, failure: 'connection' }
    await r.service.refreshDue()
    await r.service.refreshDue()
    expect(r.engine.listed).toHaveLength(1)
    expect(r.health.stateOf(id)).toBe('connected')
    expect(r.store.get(id)?.models).toHaveLength(2)
    r.advance(RETRY_MS)
    r.engine.listing = { ok: true, models: [model('new')] }
    await r.service.refreshDue()
    expect(r.store.get(id)?.models.map((each) => each.id)).toEqual(['new'])
  })

  it('says a key the service now refuses, and does not call a spent plan answered because a list was read', async () => {
    const r = rig()
    const id = await r.add()
    r.engine.listing = { ok: false, failure: 'auth' }
    expect(await r.service.check(id)).toMatchObject({ reason: 'check-failed' })
    expect(r.health.stateOf(id)).toBe('needs-sign-in')
    r.health.failed(id, 'usage-limit')
    r.engine.listing = { ok: true, models: [model('small')] }
    await r.service.check(id)
    expect(r.health.stateOf(id)).toBe('usage-limit')
  })
})

describe('the plan\'s sign-in', () => {
  it('signs a connection in again when its stored record cannot be read, unless another connection holds that account', async () => {
    const subjects = new Map<string, string>()
    const r = rig({ plan: fakePlan({ subjectOf: async (id) => subjects.get(id) }) })
    const dead = await r.plan()
    await r.service.signIn(dead)
    await vi.waitFor(() => { expect(r.service.signInState()).toEqual({ status: 'done' }) })

    const other = await r.plan()
    subjects.set(other, 'me')
    await r.service.signIn(dead)
    await vi.waitFor(() => { expect(r.service.signInState()).toMatchObject({ status: 'failed' }) })
  })

  it('shows the address, then makes one connection, and refuses the same account twice', async () => {
    const r = rig({ plan: fakePlan() })
    await r.service.signIn(undefined)
    await vi.waitFor(() => { expect(r.service.signInState()).toEqual({ status: 'done' }) })
    expect(r.store.list()).toEqual([expect.objectContaining({ kind: 'chatgpt-plan', billing: 'subscription' })])
    await r.service.signIn(undefined)
    await vi.waitFor(() => { expect(r.service.signInState()).toMatchObject({ status: 'failed' }) })
    expect(r.store.list()).toHaveLength(1)
  })

  it('never replaces one account\'s sign-in with another\'s, and keeps nothing it could not keep', async () => {
    const plan = fakePlan({ subjectOf: async () => 'someone else' })
    const r = rig({ plan })
    const id = await r.plan()
    await r.service.signIn(id)
    await vi.waitFor(() => { expect(r.service.signInState()).toMatchObject({ status: 'failed' }) })
    const unkept = rig({ plan: fakePlan({ keep: async () => false }) })
    await unkept.service.signIn(undefined)
    await vi.waitFor(() => { expect(unkept.service.signInState()).toMatchObject({ status: 'failed' }) })
    expect(unkept.store.list()).toEqual([])
  })

  it('answers with the address while it waits, and can be given up', async () => {
    const r = rig({ plan: fakePlan({ signIn: async (_client, show, signal) => { show('https://auth.example/a'); await new Promise((resolve) => { signal.addEventListener('abort', resolve) }); return { ok: false, words: 'closed' } } }) })
    await r.service.signIn(undefined)
    expect(r.service.signInState()).toEqual({ status: 'waiting', url: 'https://auth.example/a' })
    expect(await r.service.signIn(undefined)).toMatchObject({ reason: 'busy' })
    r.service.cancelSignIn()
    await vi.waitFor(() => { expect(r.service.signInState()).toEqual({ status: 'none' }) })
  })
})
