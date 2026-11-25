import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { ForgetStats } from '../forgotten-stats.js'
import type { HostSupervisor } from '../host-supervisor.js'
import { createKeyForget, payKeyDebtsWhenReady } from '../key-forget.js'
import { KEYED_PRINCIPALS_FILE, KeyedPrincipals } from '../keyed-principals.js'
import { ListeningGate } from '../listening-gate.js'
import { codePartition, createVerifierRequests } from '../verifier-requests.js'

// What Delete does to a site's lasting addresses, over the real requests and the real record of who made one, against a node that keeps its keys per scope as the
// host names it.

const SITE = 'https://garden.example'
const INTEGRATION = 'integration:https://garden.example#feed'
const OTHER = 'https://other.example'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

type Reply = HostReplies['ipfs-publish']

function setup (options: { ready?: boolean, node?: (message: { keys: string, publish: { op: string, label?: string } }) => Reply | undefined } = {}) {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-key-forget-')), 'verifier')
  dirs.push(dir)
  const keyed = new KeyedPrincipals(dir, () => {})
  const held = new Map<string, Set<string>>()
  /** How many names each key scope keeps put again, which a Delete lets go of. */
  const names = new Map<string, number>()
  const asked: Array<{ kind: string, scope: string, op: string }> = []
  const log: string[] = []
  const state = { up: true, ready: options.ready ?? true }
  const request = vi.fn(async (message: { kind: string, keys: string, publish: { op: string, label?: string } }): Promise<unknown> => {
    asked.push({ kind: message.kind, scope: message.keys, op: message.publish.op })
    if (!state.up) throw new Error('the verifier has not started')
    const given = options.node?.(message)
    if (given !== undefined) return given
    const mine = held.get(message.keys) ?? new Set<string>()
    if (message.publish.op === 'name-forget') return { ok: true, published: { op: 'name-forget', count: names.get(message.keys) ?? 0 } } satisfies Reply
    if (message.publish.op === 'keys') return { ok: true, published: { op: 'keys', keys: [...mine].map((label) => ({ label, name: `k51name-of-${label}`, cid: null, sequence: null, published: null })) } } satisfies Reply
    if (message.publish.op === 'key-delete') {
      const label = message.publish.label ?? ''
      return mine.delete(label) ? { ok: true, published: { op: 'key-delete', label } } satisfies Reply : { ok: false, failure: 'not-found', reason: 'no such key' } satisfies Reply
    }
    throw new Error(`unexpected ${message.publish.op}`)
  })
  const gate = new ListeningGate(10_000)
  gate.starting()
  gate.listening()
  const requests = createVerifierRequests({ startHost: () => {}, listeningGate: gate, supervisor: () => ({ request }) as unknown as HostSupervisor, choiceOf: () => ({}), profileOf: () => undefined, throughTunnel: () => false, generationOf: () => 0, noteKept: () => {}, noteKeyed: (principal) => { keyed.note(principal) } })
  const stats = new ForgetStats((line) => { log.push(line) })
  stats.watchKeyed(() => keyed.reading())
  const changed = vi.fn()
  const keys = createKeyForget({ keyed: () => keyed, publish: requests.verifierIpfsPublishIn, stats, ready: () => state.ready, changed })
  /** The principal makes a key the way a page does: the record first, then the node. */
  const make = (principal: string, label: string, profile?: Profile): void => {
    keyed.note(principal)
    const scope = codePartition(principal, 0, profile)
    held.set(scope, (held.get(scope) ?? new Set<string>()).add(label))
  }
  const labelsOf = (principal: string, profile?: Profile): string[] => [...held.get(codePartition(principal, 0, profile)) ?? []]
  return { dir, keyed, keys, stats, asked, log, request, changed, state, make, labelsOf, held, names }
}

describe('the principals of a site that have a lasting address', () => {
  it('lists the site\'s own and each integration of it that made one, minus the ones it is told to spare, and no other site\'s', () => {
    const { keys, make } = setup()
    make(SITE, 'site')
    make(INTEGRATION, 'feed')
    make(OTHER, 'other')
    expect(keys.principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(keys.principalsOf(SITE, [INTEGRATION])).toEqual([SITE])
    expect(keys.principalsOf('https://never.example')).toEqual([])
  })
})

describe('deleting the lasting addresses of a principal', () => {
  it('deletes every key in the shared scope and in the scope of each profile, then takes the principal out of the record for good', async () => {
    const { keys, make, labelsOf, keyed, stats, dir, changed } = setup()
    make(SITE, 'site')
    make(SITE, 'second')
    make(SITE, 'in-profile', PROFILES[0])
    make(SITE, 'in-another', PROFILES.at(-1))
    make(OTHER, 'other')
    await expect(keys.forget(SITE)).resolves.toBe('gone')
    expect(labelsOf(SITE)).toEqual([])
    for (const profile of PROFILES) expect(labelsOf(SITE, profile)).toEqual([])
    expect(labelsOf(OTHER)).toEqual(['other'])
    expect(keyed.principalsOf(SITE)).toEqual([])
    expect(new KeyedPrincipals(dir, () => {}).principalsOf(SITE)).toEqual([])
    expect(stats.reading()).toMatchObject({ dropped: 1, keyed: 1, owed: 0 })
    expect(changed).toHaveBeenCalled()
  })

  it('lets go of the names the principal keeps put again in every scope, before it lists the keys', async () => {
    const { keys, make, asked, names } = setup()
    make(SITE, 'site')
    names.set(codePartition(SITE, 0), 2)
    await expect(keys.forget(SITE)).resolves.toBe('gone')
    expect(asked.map(({ op }) => op).slice(0, 2)).toEqual(['name-forget', 'keys'])
    expect(asked.filter(({ op }) => op === 'name-forget')).toHaveLength(1 + PROFILES.length)
  })

  it('owes the names a site keeps too when the host cannot be asked to let go of them', async () => {
    const { keys, make, keyed } = setup({ node: (message) => message.publish.op === 'name-forget' ? { ok: false, failure: 'unavailable', reason: 'off' } : undefined })
    make(SITE, 'site')
    await expect(keys.forget(SITE)).resolves.toBe('not-reachable')
    expect(keys.owed()).toBe(1)
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
  })

  it('does not bring a key back across a restart: a store made anew over the same folder knows none of the site\'s principals', async () => {
    const { keys, make, dir } = setup()
    make(SITE, 'site')
    make(INTEGRATION, 'feed')
    await keys.forget(SITE)
    await keys.forget(INTEGRATION)
    const fresh = new KeyedPrincipals(dir, () => {})
    expect(fresh.principalsOf(SITE)).toEqual([])
    expect(fresh.reading()).toEqual({ principals: 0, owed: 0, blocked: false })
  })

  it('takes a key the node says it does not have for deleted', async () => {
    const { keys, make, keyed } = setup({ node: (message) => message.publish.op === 'key-delete' ? { ok: false, failure: 'not-found', reason: 'no such key' } : undefined })
    make(SITE, 'site')
    await expect(keys.forget(SITE)).resolves.toBe('gone')
    expect(keyed.principalsOf(SITE)).toEqual([])
  })

  it('asks the node nothing for a principal that made no key', async () => {
    const { keys, request } = setup()
    await expect(keys.forget(SITE)).resolves.toBe('gone')
    expect(request).not.toHaveBeenCalled()
  })

  it('keeps the principal and the keys, writes the debt down and says it could not reach the node, when the node answers that it is unavailable', async () => {
    const { keys, make, labelsOf, keyed, stats, dir } = setup({ node: () => ({ ok: false, failure: 'unavailable', reason: 'the node cannot open the keys it keeps' }) })
    make(SITE, 'site')
    await expect(keys.forget(SITE)).resolves.toBe('not-reachable')
    expect(labelsOf(SITE)).toEqual(['site'])
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
    expect(keyed.owes(SITE)).toBe(true)
    expect(new KeyedPrincipals(dir, () => {}).owed()).toEqual([SITE])
    expect(stats.reading()).toMatchObject({ 'not-reachable': 1, dropped: 0, owed: 1 })
  })

  it('says it could not reach the node when the verifier does not answer at all, and keeps the debt', async () => {
    const { keys, make, state, keyed } = setup()
    make(SITE, 'site')
    state.up = false
    await expect(keys.forget(SITE)).resolves.toBe('not-reachable')
    expect(keyed.owes(SITE)).toBe(true)
  })

  it('stops at the first scope the node cannot be asked about, since it is the same node for all of them', async () => {
    const { keys, make, asked } = setup({ node: () => ({ ok: false, failure: 'unavailable', reason: 'off' }) })
    make(SITE, 'site')
    await keys.forget(SITE)
    expect(asked).toHaveLength(1)
  })

  it('keeps the principal and says it failed, without a debt, when the node refuses to delete a key, and still tries the others', async () => {
    const { keys, make, labelsOf, keyed, stats } = setup({ node: (message) => message.publish.op === 'key-delete' && message.publish.label === 'stuck' ? { ok: false, failure: 'limit', reason: 'busy' } : undefined })
    make(SITE, 'stuck')
    make(SITE, 'fine')
    await expect(keys.forget(SITE)).resolves.toBe('failed')
    expect(labelsOf(SITE)).toEqual(['stuck'])
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
    expect(keyed.owes(SITE)).toBe(false)
    expect(stats.reading()).toMatchObject({ failed: 1, dropped: 0 })
  })

  it('keeps the principal and says it failed when the list of keys is not one it can use', async () => {
    const { keys, make, keyed } = setup({ node: (message) => message.publish.op === 'keys' ? { ok: false, failure: 'unverifiable', reason: 'odd' } : undefined })
    make(SITE, 'site')
    await expect(keys.forget(SITE)).resolves.toBe('failed')
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
  })

  it('says it failed, with the keys gone, when the record could not be written, and finds nothing to delete and drops on the next try', async () => {
    const { keys, make, keyed, dir, labelsOf } = setup()
    make(SITE, 'site')
    mkdirSync(join(dir, `${KEYED_PRINCIPALS_FILE}.${String(process.pid)}.tmp`))
    await expect(keys.forget(SITE)).resolves.toBe('failed')
    expect(labelsOf(SITE)).toEqual([])
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
    rmSync(join(dir, `${KEYED_PRINCIPALS_FILE}.${String(process.pid)}.tmp`), { recursive: true })
    await expect(keys.forget(SITE)).resolves.toBe('gone')
    expect(keyed.principalsOf(SITE)).toEqual([])
  })

  it('says it failed and asks the node nothing while the record cannot be used', async () => {
    const { keys, request, dir } = setup()
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, KEYED_PRINCIPALS_FILE), '{not json')
    expect(keys.blocked()).toBe(true)
    await expect(keys.forget(SITE)).resolves.toBe('failed')
    expect(request).not.toHaveBeenCalled()
  })
})

describe('what a report may say of it', () => {
  it('counts and logs fixed words only: no key label, name, content id or principal of a node\'s answer reaches the stats or the log', async () => {
    const hostile = (message: { publish: { op: string, label?: string } }): Reply | undefined => message.publish.op === 'keys'
      ? { ok: true, published: { op: 'keys', keys: [{ label: 'my-private-blog', name: 'k51qzi5uqu5secretname', cid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', sequence: 3, published: 1 }] } }
      : message.publish.op === 'key-delete' ? { ok: true, published: { op: 'key-delete', label: 'my-private-blog', name: 'k51qzi5uqu5secretname' } as never } : undefined
    const { keys, make, stats, log } = setup({ node: hostile })
    make(SITE, 'site')
    await keys.forget(SITE)
    const failing = setup({ node: () => ({ ok: false, failure: 'unavailable', reason: 'my-private-blog k51qzi5uqu5secretname garden.example' }) })
    failing.make(SITE, 'site')
    await failing.keys.forget(SITE)
    const seen = `${JSON.stringify(stats.reading())}\n${log.join('\n')}\n${JSON.stringify(failing.stats.reading())}\n${failing.log.join('\n')}`
    for (const secret of ['my-private-blog', 'k51qzi5uqu5secretname', 'bafybeigdy', 'garden', 'https://', 'integration:']) expect(seen).not.toContain(secret)
    expect(Object.values(stats.reading()).every((value) => Number.isSafeInteger(value))).toBe(true)
  })
})

describe('counting the lasting addresses of a site for the question', () => {
  it('counts every key of the principals in every scope while the node runs', async () => {
    const { keys, make } = setup()
    make(SITE, 'site')
    make(SITE, 'second', PROFILES[0])
    make(INTEGRATION, 'feed')
    make(OTHER, 'other')
    await expect(keys.count([SITE, INTEGRATION])).resolves.toBe(3)
  })

  it('asks nothing, and does not start the node, while it is not running', async () => {
    const { keys, make, request } = setup({ ready: false })
    make(SITE, 'site')
    await expect(keys.count([SITE])).resolves.toBeUndefined()
    expect(request).not.toHaveBeenCalled()
  })

  it('does not say when the node cannot answer, rather than saying none', async () => {
    const { keys, make } = setup({ node: () => ({ ok: false, failure: 'unavailable', reason: 'locked' }) })
    make(SITE, 'site')
    await expect(keys.count([SITE])).resolves.toBeUndefined()
  })

  it('asks nothing for no principals, and says none', async () => {
    const { keys, request } = setup()
    await expect(keys.count([])).resolves.toBe(0)
    expect(request).not.toHaveBeenCalled()
  })
})

describe('the keys a Delete owed', () => {
  it('pays them once the node can be asked, and the debt is gone after, in the record as in memory', async () => {
    const { keys, make, state, keyed, labelsOf, dir, stats } = setup()
    make(SITE, 'site')
    state.up = false
    await keys.forget(SITE)
    expect(keys.owed()).toBe(1)
    state.up = true
    await keys.payDebts()
    expect(labelsOf(SITE)).toEqual([])
    expect(keyed.principalsOf(SITE)).toEqual([])
    expect(keyed.owed()).toEqual([])
    expect(new KeyedPrincipals(dir, () => {}).owed()).toEqual([])
    expect(stats.reading()).toMatchObject({ dropped: 1, owed: 0 })
  })

  it('pays what an earlier run owed: a record made anew over the folder still has the debt', async () => {
    const first = setup()
    first.make(SITE, 'site')
    first.state.up = false
    await first.keys.forget(SITE)
    const stats = new ForgetStats(() => {})
    const held = new Set(['site'])
    const publish = vi.fn(async (_principal: string, _profile: Profile | undefined, publish: { op: string, label?: string }): Promise<Reply> => publish.op === 'keys'
      ? { ok: true, published: { op: 'keys', keys: [...held].map((label) => ({ label, name: `k51${label}`, cid: null, sequence: null, published: null })) } }
      : { ok: true, published: { op: 'key-delete', label: publish.label ?? '' } })
    const keyed = new KeyedPrincipals(first.dir, () => {})
    const later = createKeyForget({ keyed: () => keyed, publish: publish as never, stats, ready: () => true })
    expect(later.owed()).toBe(1)
    await later.payDebts()
    expect(later.owed()).toBe(0)
    expect(keyed.principalsOf(SITE)).toEqual([])
  })

  it('keeps them, without counting the miss again, while the node still cannot be asked', async () => {
    const { keys, make, state, stats, keyed } = setup()
    make(SITE, 'site')
    state.up = false
    await keys.forget(SITE)
    await keys.payDebts()
    await keys.payDebts()
    expect(keyed.owes(SITE)).toBe(true)
    expect(stats.reading()).toMatchObject({ 'not-reachable': 1 })
  })

  it('asks the node nothing when nothing is owed, and runs one payment at a time', async () => {
    const { keys, make, state, request } = setup()
    await keys.payDebts()
    expect(request).not.toHaveBeenCalled()
    make(SITE, 'site')
    state.up = false
    await keys.forget(SITE)
    state.up = true
    request.mockClear()
    await Promise.all([keys.payDebts(), keys.payDebts()])
    expect(request.mock.calls.filter(([message]) => (message as { publish: { op: string } }).publish.op === 'keys')).toHaveLength(1 + PROFILES.length)
  })
})

describe('paying the keys a Delete owed when the node runs', () => {
  function node (ready: boolean) {
    const listeners = new Set<() => void>()
    const state = { ready }
    const ensure = vi.fn(async () => { state.ready = true; for (const listener of [...listeners]) listener() })
    return { state, ensure, handle: { ready: () => state.ready, ensure, onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } }, change: () => { for (const listener of [...listeners]) listener() } }
  }
  const owedSite = async () => {
    const world = setup()
    world.make(SITE, 'site')
    world.state.up = false
    await world.keys.forget(SITE)
    world.state.up = true
    return world
  }

  it('starts nothing, and asks nothing, at launch when nothing is owed', async () => {
    const { keys, request } = setup()
    const running = node(false)
    payKeyDebtsWhenReady(running.handle, keys, 0)
    await vi.waitFor(() => { expect(running.ensure).not.toHaveBeenCalled() })
    running.change()
    expect(request).not.toHaveBeenCalled()
  })

  it('starts the node once at launch when keys are owed, and pays them', async () => {
    const { keys, labelsOf, keyed } = await owedSite()
    const running = node(false)
    payKeyDebtsWhenReady(running.handle, keys, 0)
    await vi.waitFor(() => { expect(keyed.principalsOf(SITE)).toEqual([]) })
    expect(running.ensure).toHaveBeenCalledTimes(1)
    expect(labelsOf(SITE)).toEqual([])
  })

  it('pays them each time the node becomes ready later, and not while it is not', async () => {
    const { keys, keyed, state } = await owedSite()
    const running = node(false)
    running.ensure.mockImplementation(async () => { throw new Error('switched off') })
    payKeyDebtsWhenReady(running.handle, keys, 0)
    await vi.waitFor(() => { expect(running.ensure).toHaveBeenCalled() })
    running.change()
    expect(keyed.principalsOf(SITE)).toEqual([SITE])
    expect(state.up).toBe(true)
    running.state.ready = true
    running.change()
    await vi.waitFor(() => { expect(keyed.principalsOf(SITE)).toEqual([]) })
  })
})
