import { describe, expect, it, vi } from 'vitest'
import type { CapabilityKind, Grant, Pattern } from '../../../contracts/index.js'
import { grantKey } from '../../consent/broad-grants.js'
import type { DialogCaller } from '../../consent/request-grant.js'
import { LoadChoicesStore } from '../load-choices.js'

import { createUncheckedSource } from '../unchecked-source.js'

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

describe('the held set', () => {
  it('holds a site that holds a broad grant not yet confirmed, and no other', () => {
    const { source } = setup({ [ORIGIN]: [connectAll], [OTHER]: [storage] })
    expect(source.holds(ORIGIN)).toEqual(['https', 'http'])
    expect(source.holds(OTHER)).toEqual([])
    expect(source.holds('https://nothing.eth')).toEqual([])
  })

  it('stops holding once every broad grant is confirmed, and holds again for one that is not', () => {
    const { source, choices } = setup()
    choices.confirmGrants(ORIGIN, [CONNECT_ALL], 'https')
    expect(source.holds(ORIGIN)).toEqual(['https', 'http'])
    choices.confirmGrants(ORIGIN, [SECRETS], 'https')
    expect(source.holds(ORIGIN)).toEqual(['http'])
    choices.confirmGrants(ORIGIN, [CONNECT_ALL, SECRETS], 'http')
    expect(source.holds(ORIGIN)).toEqual([])
  })

  it('does not let a confirmation over https cover a load over http, nor the other way round', () => {
    const { source, choices } = setup({ [ORIGIN]: [connectAll, secrets] })
    choices.confirmGrants(ORIGIN, [CONNECT_ALL, SECRETS], 'https')
    expect(source.holds(ORIGIN)).toEqual(['http'])
    choices.forgetConfirmedGrants(ORIGIN)
    choices.confirmGrants(ORIGIN, [CONNECT_ALL, SECRETS], 'http')
    expect(source.holds(ORIGIN)).toEqual(['https'])
  })

  it('reads the confirmed grants afresh, so forgetting them holds the site again', () => {
    const { source, choices } = setup({ [ORIGIN]: [connectAll] })
    choices.confirmGrants(ORIGIN, [CONNECT_ALL], 'https')
    choices.confirmGrants(ORIGIN, [CONNECT_ALL], 'http')
    expect(source.holds(ORIGIN)).toEqual([])
    choices.forgetConfirmedGrants(ORIGIN)
    expect(source.holds(ORIGIN)).toEqual(['https', 'http'])
  })

  it('knows the grants on disk before anything registers the site, and ignores a kind it does not know', () => {
    const { source } = setup({ [ORIGIN]: [{ capability: 'a.kind.nobody.has' as CapabilityKind, patterns: [] }], [OTHER]: [secrets] })
    expect(source.holds(ORIGIN)).toEqual([])
    expect(source.holds(OTHER)).toEqual(['https', 'http'])
  })

  it('follows a grant given or revoked, from the live grants and not only from disk', async () => {
    const rig = setup({})
    expect(rig.source.holds(ORIGIN)).toEqual([])
    rig.liveGrants.set(ORIGIN, [connectAll])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http']) })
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
  const confirmBoth = (choices: LoadChoicesStore, keys: string[]): void => {
    choices.confirmGrants(ORIGIN, keys, 'https')
    choices.confirmGrants(ORIGIN, keys, 'http')
  }

  it('ends with the grant: given again after a revoke, it is held again', async () => {
    const rig = setup({ [ORIGIN]: [connectAll] })
    confirmBoth(rig.choices, [CONNECT_ALL])
    expect(rig.source.holds(ORIGIN)).toEqual([])
    rig.persisted.set(ORIGIN, [])
    rig.liveGrants.set(ORIGIN, [])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([]) })
    expect(rig.choices.confirmedGrants(ORIGIN, 'http')).toEqual([])
    rig.liveGrants.set(ORIGIN, [connectAll])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.source.holds(ORIGIN)).toEqual(['https', 'http']) })
  })

  it('ends with a grant revoked while the site is not loaded, which only the grants on disk show', async () => {
    const rig = setup({ [ORIGIN]: [connectAll, secrets] })
    confirmBoth(rig.choices, [CONNECT_ALL, SECRETS])
    await rig.broker.revokePersisted(ORIGIN, 'secrets')
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([CONNECT_ALL]) })
    expect(rig.choices.confirmedGrants(ORIGIN, 'http')).toEqual([CONNECT_ALL])
    expect(rig.source.holds(ORIGIN)).toEqual([])
  })

  it('stays for a grant still held when another is taken away', async () => {
    const rig = setup({ [ORIGIN]: [connectAll, secrets] })
    confirmBoth(rig.choices, [CONNECT_ALL, SECRETS])
    rig.liveGrants.set(ORIGIN, [connectAll, storage])
    rig.persisted.set(ORIGIN, [connectAll])
    rig.notify(ORIGIN)
    await vi.waitFor(() => { expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([CONNECT_ALL]) })
  })

  it('is not pruned by a change to a standard-code grant', async () => {
    const rig = setup({ [ORIGIN]: [connectAll] })
    confirmBoth(rig.choices, [CONNECT_ALL])
    rig.persisted.set(ORIGIN, [])
    rig.notify(ORIGIN, 'code')
    await Promise.resolve()
    expect(rig.choices.confirmedGrants(ORIGIN, 'https')).toEqual([CONNECT_ALL])
  })
})
