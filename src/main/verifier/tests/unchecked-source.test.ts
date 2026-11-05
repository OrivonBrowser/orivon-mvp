import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CapabilityKind, Grant, Pattern } from '../../../contracts/index.js'
import { grantKey } from '../../consent/broad-grants.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import type { UncheckedSourceAnswer, UncheckedSourceFacts } from '../../consent/unchecked-source-prompt.js'
import { LoadChoicesStore } from '../load-choices.js'

// The question itself is tested in ../../consent/tests/unchecked-source-prompt.test.ts; this suite is what decides who is asked, about what, and what each answer does.
const askAbout = vi.fn<(caller: DialogCaller | undefined, facts: UncheckedSourceFacts, signal?: AbortSignal) => Promise<UncheckedSourceAnswer>>()
vi.mock('../../consent/unchecked-source-prompt.js', () => ({ askAboutUncheckedSource: askAbout }))

const { createUncheckedSource } = await import('../unchecked-source.js')

const ORIGIN = 'https://pick.eth'
const OTHER = 'https://other.eth'
const CONNECT_ALL = grantKey('tcp.connect', ['*:*'])
const SECRETS = grantKey('secrets', [])

interface Held { capability: CapabilityKind, patterns: readonly Pattern[] }

function fakeBroker (initial: Record<string, readonly Held[]> = {}, live: Record<string, readonly Held[]> = {}) {
  const persisted = new Map<string, Held[]>(Object.entries(initial).map(([origin, grants]) => [origin, [...grants]]))
  const liveGrants = new Map<string, Held[]>(Object.entries(live).map(([origin, grants]) => [origin, [...grants]]))
  const listeners: Array<(origin: string, scope?: 'code') => void> = []
  const revoked: Array<[string, string]> = []
  return {
    persisted,
    liveGrants,
    revoked,
    notify: (origin: string, scope?: 'code') => { for (const listener of listeners) listener(origin, scope) },
    broker: {
      app: {
        grants: async (origin: string) => (liveGrants.get(origin) ?? []).map((grant) => ({ origin, id: 'g', grantedAt: 0, ...grant }) as unknown as Grant),
        persistedAppsSync: () => [...persisted].map(([origin, grants]) => ({ origin, appName: undefined, pickedPaths: {}, grants: Object.fromEntries(grants.map(({ capability, patterns }) => [capability, { patterns, grantedAt: 0 }])) }))
      },
      onGrantsChanged: (listener: (origin: string, scope?: 'code') => void) => { listeners.push(listener); return () => {} },
      revokePersisted: async (origin: string, capability: CapabilityKind) => {
        revoked.push([origin, capability])
        persisted.set(origin, (persisted.get(origin) ?? []).filter((grant) => grant.capability !== capability))
        liveGrants.set(origin, (liveGrants.get(origin) ?? []).filter((grant) => grant.capability !== capability))
        return true
      }
    }
  }
}

const NOTICE = { host: 'pick.eth', row: 'https', server: 'pick.example.org', navigation: true }
const connectAll: Held = { capability: 'tcp.connect', patterns: ['*:*'] }
const secrets: Held = { capability: 'secrets', patterns: [] }
const storage: Held = { capability: 'fs', patterns: [] }

function setup (initial: Record<string, readonly Held[]> = { [ORIGIN]: [connectAll, secrets] }, tabs: Record<string, number> = { [ORIGIN]: 1 }) {
  const rig = fakeBroker(initial)
  const choices = new LoadChoicesStore(null)
  const reloads: string[] = []
  const tabsOf = (origin: string): Array<{ reload: () => void }> => Array.from({ length: tabs[origin] ?? 0 }, () => ({ reload: () => { reloads.push(origin) } }))
  const source = createUncheckedSource({ broker: rig.broker, choices, tabsOn: tabsOf, callerFor: () => ({ id: 'tab' }) as unknown as DialogCaller })
  return { ...rig, choices, reloads, source }
}

beforeEach(() => { askAbout.mockReset() })

describe('the held set', () => {
  it('holds a site that holds a broad grant not yet confirmed, and no other', () => {
    const { source } = setup({ [ORIGIN]: [connectAll], [OTHER]: [storage] })
    expect(source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
    expect(source.holds(OTHER)).toEqual([])
    expect(source.holds('https://nothing.eth')).toEqual([])
  })

  it('stops holding once every broad grant is confirmed, and holds again for one that is not', () => {
    const { source, choices } = setup()
    choices.confirmGrants(ORIGIN, [CONNECT_ALL], 'https')
    expect(source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
    choices.confirmGrants(ORIGIN, [SECRETS], 'https')
    expect(source.holds(ORIGIN)).toEqual(['http', 'node'])
    choices.confirmGrants(ORIGIN, [CONNECT_ALL, SECRETS], 'http')
    expect(source.holds(ORIGIN)).toEqual(['node'])
    choices.confirmGrants(ORIGIN, [CONNECT_ALL, SECRETS], 'node')
    expect(source.holds(ORIGIN)).toEqual([])
  })

  it('does not let a confirmation over https cover a load over http or one an Ethereum node pointed at, nor the other way round', () => {
    const { source, choices } = setup({ [ORIGIN]: [connectAll, secrets] })
    choices.confirmGrants(ORIGIN, [CONNECT_ALL, SECRETS], 'https')
    expect(source.holds(ORIGIN)).toEqual(['http', 'node'])
    choices.forgetConfirmedGrants(ORIGIN)
    choices.confirmGrants(ORIGIN, [CONNECT_ALL, SECRETS], 'http')
    expect(source.holds(ORIGIN)).toEqual(['https', 'node'])
  })

  it('reads the confirmed grants afresh, so forgetting them holds the site again', () => {
    const { source, choices } = setup({ [ORIGIN]: [connectAll] })
    choices.confirmGrants(ORIGIN, [CONNECT_ALL], 'https')
    choices.confirmGrants(ORIGIN, [CONNECT_ALL], 'http')
    choices.confirmGrants(ORIGIN, [CONNECT_ALL], 'node')
    expect(source.holds(ORIGIN)).toEqual([])
    choices.forgetConfirmedGrants(ORIGIN)
    expect(source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
  })

  it('knows the grants on disk before anything registers the site, and ignores a kind it does not know', () => {
    const { source } = setup({ [ORIGIN]: [{ capability: 'a.kind.nobody.has' as CapabilityKind, patterns: [] }], [OTHER]: [secrets] })
    expect(source.holds(ORIGIN)).toEqual([])
    expect(source.holds(OTHER)).toEqual(['https', 'http', 'node'])
  })

  it('follows a grant given or revoked, from the live grants and not only from disk', async () => {
    const rig = setup({})
    expect(rig.source.holds(ORIGIN)).toEqual([])
    rig.liveGrants.set(ORIGIN, [connectAll])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http', 'node']) })
    rig.liveGrants.set(ORIGIN, [storage])
    rig.persisted.set(ORIGIN, [])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.source.holds(ORIGIN)).toEqual([]) })
  })

  it('does not read a change to a standard-code grant as a change to the site\'s own', async () => {
    const rig = setup({})
    rig.liveGrants.set(ORIGIN, [connectAll])
    rig.notify(ORIGIN, 'code')
    await Promise.resolve()
    expect(rig.source.holds(ORIGIN)).toEqual([])
  })
})

describe('a confirmation and the grant it was given for', () => {
  const confirmEverywhere = (choices: LoadChoicesStore, keys: string[]): void => {
    choices.confirmGrants(ORIGIN, keys, 'https')
    choices.confirmGrants(ORIGIN, keys, 'http')
    choices.confirmGrants(ORIGIN, keys, 'node')
  }

  it('ends with the grant: given again after a revoke, it is held again', async () => {
    const rig = setup({ [ORIGIN]: [connectAll] })
    confirmEverywhere(rig.choices, [CONNECT_ALL])
    expect(rig.source.holds(ORIGIN)).toEqual([])
    rig.persisted.set(ORIGIN, [])
    rig.liveGrants.set(ORIGIN, [])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([]) })
    expect(rig.choices.confirmedGrants(ORIGIN, 'http')).toEqual([])
    rig.liveGrants.set(ORIGIN, [connectAll])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http', 'node']) })
  })

  it('ends with a grant revoked while the site is not loaded, which only the grants on disk show', async () => {
    const rig = setup({ [ORIGIN]: [connectAll, secrets] })
    confirmEverywhere(rig.choices, [CONNECT_ALL, SECRETS])
    await rig.broker.revokePersisted(ORIGIN, 'secrets')
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([CONNECT_ALL]) })
    expect(rig.choices.confirmedGrants(ORIGIN, 'http')).toEqual([CONNECT_ALL])
    expect(rig.source.holds(ORIGIN)).toEqual([])
  })

  it('stays for a grant still held when another is taken away', async () => {
    const rig = setup({ [ORIGIN]: [connectAll, secrets] })
    confirmEverywhere(rig.choices, [CONNECT_ALL, SECRETS])
    rig.liveGrants.set(ORIGIN, [connectAll, storage])
    rig.persisted.set(ORIGIN, [connectAll])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([CONNECT_ALL]) })
  })

  it('is not pruned by a change to a standard-code grant', async () => {
    const rig = setup({ [ORIGIN]: [connectAll] })
    confirmEverywhere(rig.choices, [CONNECT_ALL])
    rig.persisted.set(ORIGIN, [])
    rig.notify(ORIGIN, 'code')
    await Promise.resolve()
    expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([CONNECT_ALL])
  })
})

describe('the question', () => {
  const answer = (over: Partial<UncheckedSourceAnswer>): UncheckedSourceAnswer => ({ load: true, kept: [], dropped: [], ...over })

  it('names the site, its server and the unconfirmed broad grants, with the row\'s scheme', async () => {
    const { source } = setup()
    askAbout.mockResolvedValue(answer({ load: false }))
    await source.held(NOTICE)
    expect(askAbout).toHaveBeenCalledTimes(1)
    const facts = askAbout.mock.calls[0]?.[1]
    expect(facts).toMatchObject({ origin: ORIGIN, name: 'pick.eth', server: 'pick.example.org', scheme: 'https' })
    expect(facts?.grants.map(({ key, capability }) => [key, capability])).toEqual([[CONNECT_ALL, 'tcp.connect'], [SECRETS, 'secrets']])
    askAbout.mockClear()
    await source.held({ ...NOTICE, row: 'http', navigation: true })
    expect(askAbout.mock.calls[0]?.[1].scheme).toBe('http')
  })

  it('names the Ethereum node that said where the name points, and confirms over the node alone', async () => {
    const rig = setup()
    const NODE_NOTICE = { host: 'pick.eth', row: 'ipfs-node', node: 'dRPC', navigation: true }
    askAbout.mockResolvedValue(answer({ kept: [CONNECT_ALL, SECRETS] }))
    await rig.source.held(NODE_NOTICE)
    expect(askAbout.mock.calls[0]?.[1]).toMatchObject({ origin: ORIGIN, name: 'pick.eth', node: 'dRPC' })
    expect(rig.choices.confirmedGrants(ORIGIN, 'node')).toEqual([CONNECT_ALL, SECRETS])
    expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
    expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http'])
    expect(rig.reloads).toEqual([ORIGIN])
  })

  it('does not name a node for a load held for its server', async () => {
    const { source } = setup()
    askAbout.mockResolvedValue(answer({ load: false }))
    await source.held(NOTICE)
    expect(askAbout.mock.calls[0]?.[1]).not.toHaveProperty('node')
  })

  it('leaves out a grant already confirmed', async () => {
    const { source, choices } = setup()
    choices.confirmGrants(ORIGIN, [SECRETS], 'https')
    askAbout.mockResolvedValue(answer({ load: false }))
    await source.held(NOTICE)
    expect(askAbout.mock.calls[0]?.[1].grants.map(({ key }) => key)).toEqual([CONNECT_ALL])
  })

  it('on Load revokes the grants switched off, confirms the rest, and loads every tab on the site again', async () => {
    const rig = setup(undefined, { [ORIGIN]: 2 })
    askAbout.mockResolvedValue(answer({ kept: [SECRETS], dropped: [CONNECT_ALL] }))
    await rig.source.held(NOTICE)
    expect(rig.revoked).toEqual([[ORIGIN, 'tcp.connect']])
    expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([SECRETS])
    expect(rig.source.holds(ORIGIN)).toEqual(['http', 'node'])
    expect(rig.reloads).toEqual([ORIGIN, ORIGIN])
  })

  it('on Load with every switch on revokes nothing and confirms every grant', async () => {
    const rig = setup()
    askAbout.mockResolvedValue(answer({ kept: [CONNECT_ALL, SECRETS] }))
    await rig.source.held(NOTICE)
    expect(rig.revoked).toEqual([])
    expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([CONNECT_ALL, SECRETS])
    expect(rig.choices.confirmedGrants(ORIGIN, 'http')).toEqual([])
    expect(rig.choices.confirmedGrants(ORIGIN, 'node')).toEqual([])
    expect(rig.reloads).toEqual([ORIGIN])
  })

  it('ignores a key it did not offer', async () => {
    const rig = setup()
    askAbout.mockResolvedValue(answer({ kept: [CONNECT_ALL], dropped: ['fs:[]'] }))
    await rig.source.held(NOTICE)
    expect(rig.revoked).toEqual([])
  })

  it('on Not now changes nothing: no grant, no confirmation, no reload', async () => {
    const rig = setup()
    askAbout.mockResolvedValue(answer({ load: false }))
    await rig.source.held(NOTICE)
    expect(rig.revoked).toEqual([])
    expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
    expect(rig.reloads).toEqual([])
    expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
  })

  it('asks one question per site at a time', async () => {
    const rig = setup()
    let release: (value: UncheckedSourceAnswer) => void = () => {}
    askAbout.mockImplementation(async () => await new Promise<UncheckedSourceAnswer>((resolve) => { release = resolve }))
    const first = rig.source.held(NOTICE)
    await vi.waitFor(() => { expect(askAbout).toHaveBeenCalledTimes(1) })
    await rig.source.held({ ...NOTICE, navigation: false })
    await rig.source.held({ ...NOTICE, navigation: false })
    expect(askAbout).toHaveBeenCalledTimes(1)
    release(answer({ load: false }))
    await first
  })

  it('closes the open question as Not now when a page load starts under it, and asks about that page load alone', async () => {
    const rig = setup()
    const signals: Array<AbortSignal | undefined> = []
    askAbout.mockImplementationOnce(async (_caller, _facts, signal) => {
      signals.push(signal)
      return await new Promise<UncheckedSourceAnswer>((resolve) => { signal?.addEventListener('abort', () => { resolve(answer({ load: false })) }) })
    })
    askAbout.mockResolvedValue(answer({ load: false }))
    const first = rig.source.held(NOTICE)
    await vi.waitFor(() => { expect(askAbout).toHaveBeenCalledTimes(1) })
    await rig.source.held({ ...NOTICE, navigation: false })
    expect(signals[0]?.aborted).toBe(false)
    await rig.source.held({ ...NOTICE, row: 'http' })
    expect(signals[0]?.aborted).toBe(true)
    await first
    expect(askAbout).toHaveBeenCalledTimes(2)
    expect(askAbout.mock.calls[1]?.[1].scheme).toBe('http')
    expect(rig.reloads).toEqual([])
  })

  it('asks about two sites at once, each in its own', async () => {
    const rig = setup({ [ORIGIN]: [connectAll], [OTHER]: [secrets] }, { [ORIGIN]: 1, [OTHER]: 1 })
    askAbout.mockImplementation(async () => await new Promise<UncheckedSourceAnswer>(() => {}))
    void rig.source.held(NOTICE)
    void rig.source.held({ ...NOTICE, host: 'other.eth' })
    await vi.waitFor(() => { expect(askAbout).toHaveBeenCalledTimes(2) })
  })

  it('asks again for a page load after Not now, and not for a file asked for after it', async () => {
    const rig = setup()
    askAbout.mockResolvedValue(answer({ load: false }))
    await rig.source.held(NOTICE)
    await rig.source.held({ ...NOTICE, navigation: false })
    expect(askAbout).toHaveBeenCalledTimes(1)
    await rig.source.held(NOTICE)
    expect(askAbout).toHaveBeenCalledTimes(2)
  })

  it('asks nothing when no tab shows the site: a background check waits until the site is opened', async () => {
    const rig = setup(undefined, {})
    await rig.source.held({ ...NOTICE, navigation: false })
    expect(askAbout).not.toHaveBeenCalled()
    expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http', 'node'])
  })

  describe('a page load whose tab does not show the site yet', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    it('waits for the tab to show it, then asks', async () => {
      const rig = setup(undefined, {})
      let shown = false
      const choices = rig.choices
      const source = createUncheckedSource({ broker: rig.broker, choices, tabsOn: () => shown ? [{ reload: () => {} }] : [], callerFor: () => ({ id: 'tab' }) as unknown as DialogCaller })
      askAbout.mockResolvedValue(answer({ load: false }))
      const asked = source.held(NOTICE)
      await vi.advanceTimersByTimeAsync(300)
      expect(askAbout).not.toHaveBeenCalled()
      shown = true
      await vi.advanceTimersByTimeAsync(200)
      await asked
      expect(askAbout).toHaveBeenCalledTimes(1)
    })

    it('gives up after a few seconds when no tab ever shows it', async () => {
      const rig = setup(undefined, {})
      const asked = rig.source.held(NOTICE)
      await vi.advanceTimersByTimeAsync(6_000)
      await asked
      expect(askAbout).not.toHaveBeenCalled()
    })
  })

  it('asks nothing, and loads the page, when the grants it was held for are gone', async () => {
    const rig = setup()
    rig.persisted.set(ORIGIN, [])
    await rig.source.held(NOTICE)
    expect(askAbout).not.toHaveBeenCalled()
    expect(rig.reloads).toEqual([ORIGIN])
  })

  it('asks again after Load for a broad grant given since', async () => {
    const rig = setup({ [ORIGIN]: [connectAll] })
    askAbout.mockResolvedValueOnce(answer({ kept: [CONNECT_ALL] }))
    await rig.source.held(NOTICE)
    expect(rig.source.holds(ORIGIN)).toEqual(['http', 'node'])
    rig.persisted.set(ORIGIN, [connectAll, secrets])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http', 'node']) })
    askAbout.mockResolvedValueOnce(answer({ load: false }))
    await rig.source.held(NOTICE)
    expect(askAbout.mock.calls[1]?.[1].grants.map(({ key }) => key)).toEqual([SECRETS])
  })

  it('ends the confirmation of a grant of another kind that was taken back and given again, which the broker was not told of', () => {
    const rig = fakeBroker({ [ORIGIN]: [] })
    const choices = new LoadChoicesStore(null)
    let present = true
    let told: (origin: string) => void = () => {}
    const kind = {
      held: () => present ? [{ key: 'account-specific:p', words: 'Use Main for its own coin', detail: 'Account (specific)', risk: 8, icon: 'code-network' }] : [],
      revoke: () => {},
      seen: () => {},
      onChange: (listener: (origin: string) => void) => { told = listener; return () => {} }
    }
    createUncheckedSource({ broker: rig.broker, choices, tabsOn: () => [], callerFor: () => ({ id: 'tab' }) as unknown as DialogCaller, heldKinds: [kind] })
    choices.confirmGrants(ORIGIN, ['account-specific:p'], 'https')
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual(['account-specific:p'])
    present = false
    told(ORIGIN)
    present = true
    told(ORIGIN)
    expect(choices.confirmedGrants(ORIGIN, 'https')).toEqual([])
  })
})
