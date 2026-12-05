import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createOriginProfileForgetter } from '../../verifier/code-files-forget.js'
import { CodePartitions } from '../../verifier/code-partitions.js'
import { LoadChoicesStore } from '../../verifier/load-choices.js'
import { codePartition } from '../../verifier/verifier-requests.js'
import { createOnTheFlyChoices } from '../../integrations/on-the-fly-choices.js'
import { ACCOUNT_SPECIFIC_OWED_DELETE_WORDS, accountSpecificGrantsStep, confirmedGrantsStep, deleteSiteData, feedKeysStep, integrationsStep, keptFilesStep, loadChoicesStep, modelCallsStep, onTheFlyStep, permissionsStep, releasedStep, removedConnectionsStep, walletConnectionsStep } from '../delete-site-data.js'
import { allocateGroup, choiceFor, setSiteChoice } from '../../../wallet/address-groups.js'
import type { TriageEdit } from '../../../wallet/address-groups.js'
import { createAccountSpecificGrants } from '../../wallet/account-specific-grant.js'
import { CONNECTIONS_FILE, createConnections } from '../../wallet/connections.js'
import { createTriageStore } from '../../wallet/triage-store.js'
import type { DeleteStep } from '../delete-site-data.js'
import { createCallLedger } from '../../standards/model-providers/call-ledger.js'

const ORIGIN = 'https://site.example'
const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'

function recorder (): { steps: DeleteStep[], ran: string[], step: (name: string, run?: () => Promise<void> | void) => DeleteStep } {
  const ran: string[] = []
  return {
    steps: [],
    ran,
    step: (name, run) => ({ name, run: async (origin) => { ran.push(`${name}:${origin}`); await run?.() } })
  }
}

describe('deleteSiteData', () => {
  it('runs every step in order on the origin and reports success', async () => {
    const { ran, step } = recorder()
    const report = await deleteSiteData({ refusals: [], steps: [step('one'), step('two'), step('three')] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(ran).toEqual([`one:${ORIGIN}`, `two:${ORIGIN}`, `three:${ORIGIN}`])
  })

  it('answers only once the last step has finished, a slow one that deletes something included', async () => {
    const { step } = recorder()
    let finish: () => void = () => {}
    const slow = new Promise<void>((resolve) => { finish = resolve })
    let deleted = false
    let answered = false
    const reported = deleteSiteData({ refusals: [], steps: [step('before'), step('lasting addresses', async () => { await slow; deleted = true }), step('after')] }, ORIGIN)
      .then((report) => { answered = true; return report })
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(answered).toBe(false)
    finish()
    expect(await reported).toEqual({ ok: true, failed: [] })
    expect(deleted).toBe(true)
  })

  it('names a failing step and still runs the others', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('one'), step('two', () => { throw new Error('disk') }), step('three')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['two'] })
    expect(ran).toEqual([`one:${ORIGIN}`, `two:${ORIGIN}`, `three:${ORIGIN}`])
  })

  it('names every failing step, a rejected promise included', async () => {
    const { step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('one', async () => { throw new Error('a') }), step('two'), step('three', () => { throw new Error('b') })] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['one', 'three'] })
  })

  it('runs a step added to the list after the others, in its place', async () => {
    const { ran, step } = recorder()
    const base = [step('one'), step('two')]
    await deleteSiteData({ refusals: [], steps: [...base.slice(0, 1), step('added'), ...base.slice(1)] }, ORIGIN)
    expect(ran).toEqual([`one:${ORIGIN}`, `added:${ORIGIN}`, `two:${ORIGIN}`])
  })

  it('stops before any step when a refusal gives a reason, and says it', async () => {
    const { ran, step } = recorder()
    const report = await deleteSiteData({ refusals: [() => null, () => 'open'], steps: [step('one'), step('two')] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], refused: 'open' })
    expect(ran).toEqual([])
  })

  it('waits for a refusal that answers later, and an added refusal stops every step', async () => {
    const { ran, step } = recorder()
    const added = vi.fn(async () => await Promise.resolve('copying'))
    const report = await deleteSiteData({ refusals: [() => null, added], steps: [step('one')] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: [], refused: 'copying' })
    expect(added).toHaveBeenCalledWith(ORIGIN)
    expect(ran).toEqual([])
  })

  it('does not ask the later refusals once one has refused', async () => {
    const later = vi.fn(() => null)
    await deleteSiteData({ refusals: [() => 'open', later], steps: [] }, ORIGIN)
    expect(later).not.toHaveBeenCalled()
  })
})

describe('the step that forgets where a site loads from', () => {
  it("forgets the site's choice, and no other site's", async () => {
    const choices = new LoadChoicesStore(null)
    choices.setFrom(ORIGIN, SWARM_ROW)
    choices.setCrossCheck(ORIGIN, true)
    choices.setFrom('https://other.example', 'https')
    const report = await deleteSiteData({ refusals: [], steps: [loadChoicesStep((origin) => { choices.forget(origin) })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(choices.get(ORIGIN)).toEqual({ crossCheck: false })
    expect(choices.get('https://other.example').from).toBe('https')
  })

  it('is named in the report when it fails, and the steps after it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [loadChoicesStep(() => { throw new Error('read-only profile') }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [loadChoicesStep(() => {}).name] })
    expect(ran).toEqual([`after:${ORIGIN}`])
  })

  it('is refused with the rest when the site is in use, and forgets nothing', async () => {
    const choices = new LoadChoicesStore(null)
    choices.setFrom(ORIGIN, SWARM_ROW)
    const report = await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: [loadChoicesStep((origin) => { choices.forget(origin) })] }, ORIGIN)
    expect(report.ok).toBe(false)
    expect(choices.get(ORIGIN).from).toBe(SWARM_ROW)
  })
})

describe('the step that forgets the integrations a site was let run for itself', () => {
  const choice = (origin: string): Parameters<ReturnType<typeof createOnTheFlyChoices>['put']>[0] =>
    ({ origin, declarationId: 'price', declarationHash: 'a'.repeat(64), name: 'Price', codes: ['BTC_PRICE_0_1'] })

  it('waits for the host to end, forgets the site\'s choices and no other site\'s', async () => {
    const choices = createOnTheFlyChoices(null)
    choices.put(choice(ORIGIN))
    choices.put(choice('https://other.example'))
    const ended: string[] = []
    const report = await deleteSiteData({ refusals: [], steps: [onTheFlyStep(async (origin) => { await Promise.resolve(); ended.push(origin); choices.forget(origin) })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(ended).toEqual([ORIGIN])
    expect(choices.ofSite(ORIGIN)).toEqual([])
    expect(choices.ofSite('https://other.example')).toHaveLength(1)
  })

  it('is named in the report when a host does not exit, and the steps around it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('before'), onTheFlyStep(async () => { throw new Error('did not exit') }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [onTheFlyStep(() => {}).name] })
    expect(ran).toEqual([`before:${ORIGIN}`, `after:${ORIGIN}`])
  })

  it('is a step apart from the choice of where the site loads from', () => {
    expect(onTheFlyStep(() => {}).name).not.toBe(loadChoicesStep(() => {}).name)
  })
})

describe('the step that forgets the grants a site confirmed for loading from its server', () => {
  const KEY = 'https.connect:["*"]'
  const stepsFor = (choices: LoadChoicesStore): DeleteStep[] => [
    loadChoicesStep((origin) => { choices.forget(origin) }),
    confirmedGrantsStep((origin) => { choices.forgetConfirmedGrants(origin) })
  ]

  it('leaves the site no confirmed grant, and no other site loses one', async () => {
    const choices = new LoadChoicesStore(null)
    choices.setFrom(ORIGIN, SWARM_ROW)
    choices.confirmGrants(ORIGIN, [KEY], 'https')
    choices.confirmGrants('https://other.example', [KEY], 'https')
    const report = await deleteSiteData({ refusals: [], steps: stepsFor(choices) }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(choices.get(ORIGIN)).toEqual({ crossCheck: false })
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
    expect(choices.confirmedGrants('https://other.example', 'https')).toEqual([KEY])
  })

  it('forgets the grants of a site that chose no source', async () => {
    const choices = new LoadChoicesStore(null)
    choices.confirmGrants(ORIGIN, [KEY], 'https')
    await deleteSiteData({ refusals: [], steps: stepsFor(choices) }, ORIGIN)
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
  })

  it('is its own step, named apart from the choice of where the site loads from', () => {
    expect(confirmedGrantsStep(() => {}).name).not.toBe(loadChoicesStep(() => {}).name)
  })

  it('is named in the report when it fails, and the steps around it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('before'), confirmedGrantsStep(() => { throw new Error('read-only profile') }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [confirmedGrantsStep(() => {}).name] })
    expect(ran).toEqual([`before:${ORIGIN}`, `after:${ORIGIN}`])
  })

  it('names the choice step alone when only that one fails, and still forgets the grants', async () => {
    const choices = new LoadChoicesStore(null)
    choices.confirmGrants(ORIGIN, [KEY], 'https')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [loadChoicesStep(() => { throw new Error('read-only profile') }), confirmedGrantsStep((origin) => { choices.forgetConfirmedGrants(origin) })] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [loadChoicesStep(() => {}).name] })
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
  })

  it('is refused with the rest when the site is in use, and forgets nothing', async () => {
    const choices = new LoadChoicesStore(null)
    choices.confirmGrants(ORIGIN, [KEY], 'https')
    const report = await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: stepsFor(choices) }, ORIGIN)
    expect(report.ok).toBe(false)
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([KEY])
  })
})

describe('the step that forgets what a site asked the IPFS node to keep', () => {
  const INTEGRATION = `integration:${ORIGIN}#feed`

  it('forgets the site\'s own principal and each integration of it, and no other site\'s', async () => {
    const forget = vi.fn(async (_principal: string) => {})
    const principalsOf = vi.fn((origin: string) => [origin, INTEGRATION])
    const report = await deleteSiteData({ refusals: [], steps: [keptFilesStep({ principalsOf, forget })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(principalsOf).toHaveBeenCalledWith(ORIGIN)
    expect(forget.mock.calls.map((call) => call[0])).toEqual([ORIGIN, INTEGRATION])
  })

  it('is named in the report when a principal could not be forgotten, after every principal was tried and with the steps after it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const forget = vi.fn(async (principal: string) => { if (principal === ORIGIN) throw new Error('the IPFS node is off') })
    const report = await deleteSiteData({ refusals: [], steps: [keptFilesStep({ principalsOf: () => [ORIGIN, INTEGRATION], forget }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('deleting again does not retry them')] })
    expect(report.ok ? [] : report.later).toEqual([expect.stringContaining('Clearing Cached files under Privacy removes them, along with everything else the node keeps for other sites and integrations.')])
    expect(forget).toHaveBeenCalledTimes(2)
    expect(ran).toEqual([`after:${ORIGIN}`])
  })

  it('is not run for a site in use', async () => {
    const forget = vi.fn(async () => {})
    await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: [keptFilesStep({ principalsOf: (origin) => [origin], forget })] }, ORIGIN)
    expect(forget).not.toHaveBeenCalled()
  })
})

describe('the step that removes the keys of the Swarm feeds a site publishes under', () => {
  const INTEGRATION = `integration:${ORIGIN}#feed`

  it('removes nothing unless the person ticked the keys on the question that says the addresses stop being updated', async () => {
    const drop = vi.fn(async (_principal: string) => 1)
    const report = await deleteSiteData({ refusals: [], steps: [feedKeysStep({ principalsOf: () => [ORIGIN], drop, chosen: false })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(drop).not.toHaveBeenCalled()
  })

  it('removes the keys of the site\'s own principal and each integration of it, and of no other site', async () => {
    const drop = vi.fn(async (_principal: string) => 1)
    const principalsOf = vi.fn((origin: string) => [origin, INTEGRATION])
    const report = await deleteSiteData({ refusals: [], steps: [feedKeysStep({ principalsOf, drop, chosen: true })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(principalsOf).toHaveBeenCalledWith(ORIGIN)
    expect(drop.mock.calls.map((call) => call[0])).toEqual([ORIGIN, INTEGRATION])
  })

  it('is named in the report when a principal\'s keys could not be removed, after every principal was tried', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const drop = vi.fn(async (principal: string) => { if (principal === ORIGIN) throw new Error('a key could not be removed') })
    const report = await deleteSiteData({ refusals: [], steps: [feedKeysStep({ principalsOf: () => [ORIGIN, INTEGRATION], drop, chosen: true })] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['Swarm feed keys'] })
    expect(drop).toHaveBeenCalledTimes(2)
  })

  it('is not run for a site in use', async () => {
    const drop = vi.fn(async () => 1)
    await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: [feedKeysStep({ principalsOf: (origin) => [origin], drop, chosen: true })] }, ORIGIN)
    expect(drop).not.toHaveBeenCalled()
  })
})

describe('a site that kept files in the IPFS node, deleted and visited again', () => {
  const INTEGRATION = `integration:${ORIGIN}#feed`
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })

  /** The node as the host reaches it: what is pinned and what is cached, per partition name. */
  function world () {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-delete-ipfs-'))
    dirs.push(dir)
    const parts = new CodePartitions(dir, () => 'a'.repeat(64))
    const pinned = new Map<string, Set<string>>()
    const cached = new Map<string, Set<string>>()
    const at = (map: Map<string, Set<string>>, principal: string, profile?: Profile): Set<string> => {
      const name = codePartition(principal, parts.generationOf(principal, profile), profile)
      const set = map.get(name) ?? new Set<string>()
      map.set(name, set)
      return set
    }
    // What a site's code does through IPFS_0_1, in the shared partition or in a profile's: keep (recorded, then pinned and so cached), fetch (cached), read what is cached, list.
    const site = {
      pin: (principal: string, cid: string, profile?: Profile) => { parts.noteKept(principal); at(pinned, principal, profile).add(cid); at(cached, principal, profile).add(cid) },
      fetch: (principal: string, cid: string, profile?: Profile) => { at(cached, principal, profile).add(cid) },
      read: (principal: string, cid: string, profile?: Profile) => at(cached, principal, profile).has(cid),
      list: (principal: string, profile?: Profile) => [...at(pinned, principal, profile)]
    }
    const pins = vi.fn(async (principal: string, profile?: Profile): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: site.list(principal, profile).map((cid) => ({ cid })) }))
    const unpin = vi.fn(async (principal: string, profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => at(pinned, principal, profile).delete(cid) ? { ok: true, pin: { cid } } : { ok: false, failure: 'not-found', reason: 'no such pin' })
    const step = keptFilesStep({ principalsOf: (origin) => parts.principalsOf(origin), forget: createCodeFilesForgetter({ partitions: () => parts, profiles: [undefined, ...PROFILES], pins, unpin }) })
    const forgetInProfile = createOriginProfileForgetter({ partitions: () => parts, pins, unpin })
    return { parts, site, step, pinned, pins, unpin, forgetInProfile }
  }

  it('finds none of its pins, and none of the blocks cached for it, so it cannot recognise the person', async () => {
    const { site, step } = world()
    const bits = Array.from({ length: 32 }, (_, bit) => `bafy-bit-${String(bit)}`)
    for (const cid of bits) site.pin(ORIGIN, cid)
    site.pin(INTEGRATION, 'bafy-integration')
    expect(site.list(ORIGIN)).toHaveLength(32)
    expect(await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(site.list(ORIGIN)).toEqual([])
    expect(site.list(INTEGRATION)).toEqual([])
    expect(bits.some((cid) => site.read(ORIGIN, cid))).toBe(false)
    expect(site.read(INTEGRATION, 'bafy-integration')).toBe(false)
  })

  it('lets go of every pin, so none is left counted against the shared budget', async () => {
    const { site, step, pinned } = world()
    for (const cid of ['a', 'b', 'c']) site.pin(ORIGIN, cid)
    await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)
    expect([...pinned.values()].reduce((total, set) => total + set.size, 0)).toBe(0)
  })

  it('lets go of the pins a site kept inside a tunnel profile, so none is left counted against the budget under a retired name', async () => {
    const { site, step, pinned } = world()
    site.pin(ORIGIN, 'shared')
    site.pin(ORIGIN, 'in-nym', 'nym')
    site.pin(ORIGIN, 'in-proxy', 'socks5')
    site.pin(ORIGIN, 'in-direct', 'direct')
    site.pin(INTEGRATION, 'integration-in-nym', 'nym')
    site.pin('https://other.example', 'theirs', 'nym')
    expect(await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect([...pinned.entries()].filter(([name]) => !name.includes('other.example')).reduce((total, [, set]) => total + set.size, 0)).toBe(0)
    expect(site.list('https://other.example', 'nym')).toEqual(['theirs'])
    expect(site.read(ORIGIN, 'in-nym', 'nym')).toBe(false)
  })

  it('makes what a site cached inside a profile unreachable there once the profile\'s storage is removed, and leaves its other partitions as they were', async () => {
    const { site, forgetInProfile } = world()
    site.pin(ORIGIN, 'in-nym', 'nym')
    site.fetch(ORIGIN, 'read-in-nym', 'nym')
    site.pin(ORIGIN, 'shared')
    site.pin(ORIGIN, 'in-proxy', 'socks5')
    await forgetInProfile(ORIGIN, 'nym')
    expect(site.read(ORIGIN, 'in-nym', 'nym')).toBe(false)
    expect(site.read(ORIGIN, 'read-in-nym', 'nym')).toBe(false)
    expect(site.list(ORIGIN)).toEqual(['shared'])
    expect(site.list(ORIGIN, 'socks5')).toEqual(['in-proxy'])
  })

  it('leaves another site\'s pins and cache alone', async () => {
    const { site, step } = world()
    site.pin('https://other.example', 'bafy-other')
    site.pin(ORIGIN, 'bafy-mine')
    await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)
    expect(site.list('https://other.example')).toEqual(['bafy-other'])
    expect(site.read('https://other.example', 'bafy-other')).toBe(true)
  })

  it('makes unreachable what a site only read, without starting the node for a site that kept nothing', async () => {
    const { site, step, pins, unpin } = world()
    site.fetch(ORIGIN, 'bafy-read')
    expect(site.read(ORIGIN, 'bafy-read')).toBe(true)
    await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)
    expect(site.read(ORIGIN, 'bafy-read')).toBe(false)
    expect(pins).not.toHaveBeenCalled()
    expect(unpin).not.toHaveBeenCalled()
  })

  it('keeps a site that keeps again after the delete in a partition of its own', async () => {
    const { site, step } = world()
    site.pin(ORIGIN, 'before')
    await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)
    site.pin(ORIGIN, 'after')
    expect(site.list(ORIGIN)).toEqual(['after'])
    expect(await deleteSiteData({ refusals: [], steps: [step] }, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(site.list(ORIGIN)).toEqual([])
    expect(site.read(ORIGIN, 'after')).toBe(false)
  })
})

describe('integrationsStep', () => {
  /** A step over the ids `provided`, of which the person ticked `chosen` (by default every one). */
  const step = (provided: readonly string[], remove: (id: string) => ReturnType<Parameters<typeof integrationsStep>[0]['remove']>, chosen: readonly string[] = provided): DeleteStep =>
    integrationsStep({ providedBy: (origin) => origin === ORIGIN ? provided.map((id) => ({ id })) : [], chosen, remove })

  it('removes each integration the person ticked, in the registry\'s order, and none of another site', async () => {
    const removed: string[] = []
    const run = step([`${ORIGIN}#a`, `${ORIGIN}#b`], async (id) => { removed.push(id); return { ok: true } })
    await run.run(ORIGIN)
    await run.run('https://other.example')
    expect(removed).toEqual([`${ORIGIN}#a`, `${ORIGIN}#b`])
  })

  it('removes nothing the person did not tick', async () => {
    const removed: string[] = []
    const run = step([`${ORIGIN}#a`, `${ORIGIN}#b`], async (id) => { removed.push(id); return { ok: true } }, [`${ORIGIN}#b`])
    await run.run(ORIGIN)
    expect(removed).toEqual([`${ORIGIN}#b`])
    removed.length = 0
    await step([`${ORIGIN}#a`, `${ORIGIN}#b`], async (id) => { removed.push(id); return { ok: true } }, []).run(ORIGIN)
    expect(removed).toEqual([])
  })

  it('does not release anything itself: the step after it does, once the removals are over', async () => {
    const release = vi.fn(async () => 'released' as const)
    const order: string[] = []
    const plan = { refusals: [], steps: [
      integrationsStep({ providedBy: (origin) => origin === ORIGIN ? [{ id: `${ORIGIN}#a` }] : [], chosen: [`${ORIGIN}#a`], remove: async (id) => { order.push(`remove ${id}`); return { ok: true } } }),
      releasedStep(async (origin) => { order.push(`release ${origin}`); return await release() })
    ] }
    expect(await deleteSiteData(plan, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(order).toEqual([`remove ${ORIGIN}#a`, `release ${ORIGIN}`])
  })

  it('is named integrations, and does nothing for a site that added none', async () => {
    const remove = vi.fn(async () => ({ ok: true as const }))
    const run = step([], remove)
    expect(run.name).toBe('integrations')
    await run.run(ORIGIN)
    expect(remove).not.toHaveBeenCalled()
  })

  it('tries every integration when one is refused, then fails, naming the ones it could not remove', async () => {
    const removed: string[] = []
    const run = step([`${ORIGIN}#a`, `${ORIGIN}#b`, `${ORIGIN}#c`], async (id) => {
      removed.push(id)
      return id.endsWith('#b') ? { ok: false, reason: 'host-running' } : { ok: true }
    })
    await expect(run.run(ORIGIN)).rejects.toThrow(`${ORIGIN}#b (host-running)`)
    expect(removed).toEqual([`${ORIGIN}#a`, `${ORIGIN}#b`, `${ORIGIN}#c`])
  })

  it('fails when a removal throws, and still removes the others', async () => {
    const removed: string[] = []
    const run = step([`${ORIGIN}#a`, `${ORIGIN}#b`], async (id) => {
      removed.push(id)
      if (id.endsWith('#a')) throw new Error('disk')
      return { ok: true }
    })
    await expect(run.run(ORIGIN)).rejects.toThrow('disk')
    expect(removed).toEqual([`${ORIGIN}#a`, `${ORIGIN}#b`])
  })

  it('is named integrations in the delete report when it fails, and the steps after it still run', async () => {
    const { ran, step: recording } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({
      refusals: [],
      steps: [step([`${ORIGIN}#a`], async () => ({ ok: false, reason: 'not-saved' })), recording('after')]
    }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['integrations'] })
    expect(ran).toEqual([`after:${ORIGIN}`])
  })
})

describe('the step that forgets how a site was connected to the wallet', () => {
  const OTHER = 'https://other.example'
  const BROUGHT = `integration:${ORIGIN}#scores`
  const ETH = 'ETH_0_1'

  /** A wallet that connected three callers, each with an address of its own, and the site's switch-off. */
  function connectedWallet () {
    const triage = createTriageStore({ log: () => {} })
    const connections = createConnections({ triage, log: () => {} })
    for (const [index, principal] of [ORIGIN, OTHER, BROUGHT].entries()) {
      const id = `site-${String(index + 1)}`
      const edit = triage.edit((state): TriageEdit => {
        const group = allocateGroup(state, { id, label: `Separate for ${principal}`.slice(0, 60), codes: [ETH] })
        return group.ok ? setSiteChoice(group.state, { principal, code: ETH, groupId: id }) : group
      })
      expect(edit.ok).toBe(true)
      connections.connected(principal, [ETH], 'level-4')
    }
    connections.switchOff(ORIGIN, ETH, 'sign')
    return { triage, connections }
  }

  it('forgets the connection, the switch-off and the address choices of the site and of what it brought, and no other site\'s', async () => {
    const { triage, connections } = connectedWallet()
    const report = await deleteSiteData({ refusals: [], steps: [walletConnectionsStep((origin) => { connections.forget(origin) })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(connections.get(ORIGIN, ETH)).toBeUndefined()
    expect(connections.list().map((record) => record.principal)).toEqual([OTHER])
    expect(choiceFor(triage.state(), ORIGIN, ETH)).toBeUndefined()
    expect(choiceFor(triage.state(), BROUGHT, ETH)).toBeUndefined()
    expect(choiceFor(triage.state(), OTHER, ETH)).toBeDefined()
  })

  it('leaves the next connection of the site to ask again: nothing of the switch-off or the old address survives', async () => {
    const { triage, connections } = connectedWallet()
    const spent = triage.state().next[ETH]
    await deleteSiteData({ refusals: [], steps: [walletConnectionsStep((origin) => { connections.forget(origin) })] }, ORIGIN)
    expect(connections.get(ORIGIN, ETH)?.switchedOff).toBeUndefined()
    expect(triage.state().next[ETH]).toBe(spent)
  })

  it('is reported as failed, never as done, while the file of connections could not be read, and writes the forget down', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-delete-connections-'))
    try {
      mkdirSync(join(dir, CONNECTIONS_FILE))
      const triage = createTriageStore({ log: () => {} })
      const connections = createConnections({ dir, triage, log: () => {} })
      connections.connected(ORIGIN, [ETH], 'level-4')
      const error = vi.spyOn(console, 'error').mockImplementation(() => {})
      const report = await deleteSiteData({ refusals: [], steps: [walletConnectionsStep((origin) => { connections.forget(origin) })] }, ORIGIN)
      error.mockRestore()
      expect(report).toEqual({ ok: false, failed: [walletConnectionsStep(() => {}).name] })
      expect(connections.get(ORIGIN, ETH)).toBeUndefined()
      expect(readdirSync(dir)).toContain('connections-owed.json')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is its own step, named in the report when it fails, and the steps around it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('before'), walletConnectionsStep(() => { throw new Error('the address choices could not be forgotten') }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [walletConnectionsStep(() => {}).name] })
    expect(walletConnectionsStep(() => {}).name).not.toBe(confirmedGrantsStep(() => {}).name)
    expect(ran).toEqual([`before:${ORIGIN}`, `after:${ORIGIN}`])
  })

  it('keeps the address choice with the grants when the permissions step failed, and names both steps', async () => {
    const { triage, connections } = connectedWallet()
    const failed = new Set<string>()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [permissionsStep(async () => { throw new Error('disk') }, failed), walletConnectionsStep((origin) => { connections.forget(origin) }, failed)] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: ['permissions', walletConnectionsStep(() => {}).name] })
    expect(choiceFor(triage.state(), ORIGIN, ETH)).toBeDefined()
    expect(connections.get(ORIGIN, ETH)).toBeDefined()
    const again = await deleteSiteData({ refusals: [], steps: [permissionsStep(() => {}, failed), walletConnectionsStep((origin) => { connections.forget(origin) }, failed)] }, ORIGIN)
    expect(again).toEqual({ ok: true, failed: [] })
    expect(choiceFor(triage.state(), ORIGIN, ETH)).toBeUndefined()
  })

  it('forgets nothing when the site is in use', async () => {
    const { connections } = connectedWallet()
    const report = await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: [walletConnectionsStep((origin) => { connections.forget(origin) })] }, ORIGIN)
    expect(report.ok).toBe(false)
    expect(connections.get(ORIGIN, ETH)).toBeDefined()
  })
})

describe('forgetting what a site\'s own integrations may use of an Account', () => {
  const OTHER = 'https://other.example'
  const PRINCIPAL = `integration:${ORIGIN}#token`
  const grantFor = (principal: string, origin: string, duration: 'remembered' | 'this-time' = 'remembered') =>
    ({ principal, origin, declarationHash: 'a'.repeat(64), account: { entryId: 'builtin:orivon-mnemonic', accountId: 'main', label: 'Main account' }, duration }) as const

  it('forgets every Account (specific) grant of an integration of the site, remembered or given for this time, and no other site\'s', async () => {
    const grants = createAccountSpecificGrants(null)
    grants.grant(grantFor(PRINCIPAL, ORIGIN))
    grants.grant(grantFor(`integration:${ORIGIN}#second`, ORIGIN, 'this-time'))
    grants.grant(grantFor(`integration:${OTHER}#token`, OTHER))
    const report = await deleteSiteData({ refusals: [], steps: [accountSpecificGrantsStep((origin) => { grants.forgetOrigin(origin) })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(grants.ofOrigin(ORIGIN)).toEqual([])
    expect(grants.ofOrigin(OTHER)).toHaveLength(1)
  })

  it('reaches a grant the permissions step cannot: the site\'s own grants are not an integration principal\'s', async () => {
    const grants = createAccountSpecificGrants(null)
    grants.grant(grantFor(PRINCIPAL, ORIGIN))
    await deleteSiteData({ refusals: [], steps: [permissionsStep(() => {}, new Set())] }, ORIGIN)
    expect(grants.ofOrigin(ORIGIN)).toHaveLength(1)
    await deleteSiteData({ refusals: [], steps: [accountSpecificGrantsStep((origin) => { grants.forgetOrigin(origin) })] }, ORIGIN)
    expect(grants.ofOrigin(ORIGIN)).toEqual([])
  })

  it('is its own step, named in the report when it fails, and the steps around it still run', async () => {
    const { ran, step } = recorder()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [step('before'), accountSpecificGrantsStep(() => { throw new Error('the grants could not be removed') }), step('after')] }, ORIGIN)
    error.mockRestore()
    expect(report).toEqual({ ok: false, failed: [accountSpecificGrantsStep(() => {}).name] })
    expect(accountSpecificGrantsStep(() => {}).name).not.toBe(walletConnectionsStep(() => {}).name)
    expect(ran).toEqual([`before:${ORIGIN}`, `after:${ORIGIN}`])
  })

  describe('when the file that keeps them cannot be used', () => {
    const blockedFile = (): string => {
      const dir = mkdtempSync(join(tmpdir(), 'orivon-acct-step-'))
      const path = join(dir, 'integrations', 'account-specific.json')
      mkdirSync(join(dir, 'integrations'))
      writeFileSync(path, '{"version":9,"grants":[]}')
      return path
    }

    it('is told in its own sentence as written down, and never as done, with no second Delete offered', async () => {
      const path = blockedFile()
      const log = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const grants = createAccountSpecificGrants(path)
        const report = await deleteSiteData({ refusals: [], steps: [accountSpecificGrantsStep((origin) => { grants.forgetOrigin(origin) })] }, ORIGIN)
        expect(report).toEqual({ ok: false, failed: [], later: [ACCOUNT_SPECIFIC_OWED_DELETE_WORDS] })
        expect(ACCOUNT_SPECIFIC_OWED_DELETE_WORDS).toContain('written down')
        expect(ACCOUNT_SPECIFIC_OWED_DELETE_WORDS).not.toMatch(/forgot|deleted/i)
        expect(readdirSync(join(path, '..')).sort()).toEqual(['account-specific-owed.json', 'account-specific.json', 'account-specific.json.corrupt'])
      } finally {
        log.mockRestore()
        vi.restoreAllMocks()
        rmSync(join(path, '..', '..'), { recursive: true, force: true })
      }
    })

    it('is a failure of the step by its name when the forget could not be written down either', async () => {
      const path = blockedFile()
      mkdirSync(join(path, '..', 'account-specific-owed.json'))
      vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const grants = createAccountSpecificGrants(path)
        const report = await deleteSiteData({ refusals: [], steps: [accountSpecificGrantsStep((origin) => { grants.forgetOrigin(origin) })] }, ORIGIN)
        expect(report).toEqual({ ok: false, failed: [accountSpecificGrantsStep(() => {}).name] })
      } finally {
        vi.restoreAllMocks()
        rmSync(join(path, '..', '..'), { recursive: true, force: true })
      }
    })
  })

  it('forgets nothing when the site is in use', async () => {
    const grants = createAccountSpecificGrants(null)
    grants.grant(grantFor(PRINCIPAL, ORIGIN))
    const report = await deleteSiteData({ refusals: [() => 'a tab of this site is open'], steps: [accountSpecificGrantsStep((origin) => { grants.forgetOrigin(origin) })] }, ORIGIN)
    expect(report.ok).toBe(false)
    expect(grants.ofOrigin(ORIGIN)).toHaveLength(1)
  })
})

describe('the step that forgets the calls a site made to the person\'s AI models', () => {
  const call = (caller: string): Parameters<ReturnType<typeof createCallLedger>['record']>[0] => ({ at: 1_800_000_000_000, caller, provider: 'model-0123456789ab', model: 'small', destination: 'https://api.example.test', inputTokens: 4, outputTokens: 2, outcome: 'end' })

  it('forgets the calls of the site and of its integrations, and no other site\'s', async () => {
    const ledger = createCallLedger({ now: () => 1_800_000_000_000 })
    ledger.record(call(ORIGIN))
    ledger.record(call(`integration:${ORIGIN}#agent`))
    ledger.record(call('https://other.example'))
    const report = await deleteSiteData({ refusals: [], steps: [modelCallsStep((origin) => { ledger.forgetSite(origin) })] }, ORIGIN)
    expect(report).toEqual({ ok: true, failed: [] })
    expect(ledger.entries().map((entry) => entry.caller)).toEqual(['https://other.example'])
  })

  it('is named in the report when it fails, and the steps after it still run', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { ran, step } = recorder()
    const report = await deleteSiteData({ refusals: [], steps: [modelCallsStep(() => { throw new Error('disk') }), step('after')] }, ORIGIN)
    expect(report).toEqual({ ok: false, failed: ['record of calls to your AI models'] })
    expect(ran).toEqual([`after:${ORIGIN}`])
  })
})

describe('releasedStep', () => {
  it('asks to release the site, and is done when it was, stayed or held nothing', async () => {
    const release = vi.fn(async (_origin: string) => 'stays' as const)
    expect(await deleteSiteData({ refusals: [], steps: [releasedStep(release)] }, ORIGIN)).toEqual({ ok: true, failed: [] })
    expect(release).toHaveBeenCalledExactlyOnceWith(ORIGIN)
  })

  it('is named in `later`, not in `failed`, when something stayed or the ask failed: a second Delete does not find the site', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const stuck = await deleteSiteData({ refusals: [], steps: [releasedStep(async () => 'stuck')] }, ORIGIN)
    const rejected = await deleteSiteData({ refusals: [], steps: [releasedStep(async () => { throw new Error('disk') })] }, ORIGIN)
    error.mockRestore()
    for (const report of [stuck, rejected]) expect(report).toEqual({ ok: false, failed: [], later: [expect.stringContaining('next time it starts')] })
  })

  it('tells each note once, even when two steps have the same', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const report = await deleteSiteData({ refusals: [], steps: [releasedStep(async () => 'stuck'), releasedStep(async () => 'stuck')] }, ORIGIN)
    error.mockRestore()
    expect(report).toMatchObject({ later: [expect.any(String)] })
  })
})
