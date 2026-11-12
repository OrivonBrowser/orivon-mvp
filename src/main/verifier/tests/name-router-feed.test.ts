import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { NameRouter } from '../../../protocols/name-router.js'
import type { NameGroup } from '../../../protocols/name-router.js'
import { builtIn, installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { followNameRouter, nameGroupsOf } from '../name-router-feed.js'
import type { NameRouterSource } from '../name-router-feed.js'

function resolver (id: string, namespace: string, origin?: string): ReturnType<typeof installed> {
  return installed(resolverDeclaration(id, [namespace]), namespace, origin)
}

const ENS = builtIn('ens', 'name-resolution', '.eth', { provides: ['NAMES_0_1'] })

function source (entries: readonly IntegrationEntry[], extra: { revoked?: (entry: IntegrationEntry) => string | undefined, stopped?: ReadonlySet<Principal> } = {}): NameRouterSource & { set: (next: readonly IntegrationEntry[]) => void } {
  let current = entries
  const listeners = new Set<() => void>()
  return {
    entries: () => current,
    revocationOf: (entry) => extra.revoked?.(entry),
    grants: { stopped: () => extra.stopped ?? new Set() },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next) => { current = next; for (const listener of [...listeners]) listener() }
  }
}

const rowsOf = (groups: readonly NameGroup[], key: string): Array<[string, string]> => (groups.find((group) => group.key === key)?.rows ?? []).map((row) => [row.id, row.state])

describe('the groups of the name router', () => {
  it('are the registry\'s name resolvers grouped by namespace, in the person\'s order, a built-in row among them like any', () => {
    const entries = seeded(ENS, resolver('a', '.orv'), resolver('b', '.orv', 'https://other.example'), resolver('c', '.sol'))
    const groups = nameGroupsOf(source(entries), new Set(), () => {})
    expect(groups.map((group) => group.key).sort()).toEqual(['.eth', '.orv', '.sol'])
    expect(rowsOf(groups, '.eth')).toEqual([['builtin:ens', 'on']])
    expect(rowsOf(groups, '.orv').map(([id]) => id.split('#')[1])).toEqual(['a', 'b'])
    expect(groups.flatMap((group) => group.rows).every((row) => row.kind === 'integration')).toBe(true)
  })

  it('follow the order of the rows, not the order they are listed in', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.orv', 'https://other.example'))
    const reversed = entries.map((entry) => entry.key === '.orv' ? { ...entry, order: entry.order === 0 ? 1 : 0 } : entry)
    expect(rowsOf(nameGroupsOf(source(reversed), new Set(), () => {}), '.orv').map(([id]) => id.split('#')[1])).toEqual(['b', 'a'])
  })

  it('leave out every row that is not a name resolver', () => {
    const entries = seeded(ENS, builtIn('node', 'network-node', 'ETH_NET_0_1_READONLY'))
    expect(nameGroupsOf(source(entries), new Set(), () => {}).map((group) => group.key)).toEqual(['.eth'])
  })

  it('read a row as on or off by its state, and an asking row as on', () => {
    const [row] = seeded(resolver('a', '.orv'))
    const read = (state: IntegrationEntry['state']): string | undefined => rowsOf(nameGroupsOf(source([{ ...row!, state }]), new Set(), () => {}), '.orv')[0]?.[1]
    expect(read('on')).toBe('on')
    expect(read('off')).toBe('off')
    expect(read('ask')).toBe('on')
  })

  it('read a row as revoked when the revocation list names it, whatever its state, and a row of a stopped integration as stopped', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.sol', 'https://other.example'), resolver('c', '.nym', 'https://third.example'))
    const [a, b, c] = entries
    const groups = nameGroupsOf(source([{ ...a!, state: 'off' }, b!, c!], { revoked: (entry) => entry.id === a!.id ? 'It was withdrawn.' : undefined, stopped: new Set([b!.principal!]) }), new Set(), () => {})
    expect(rowsOf(groups, '.orv')[0]?.[1]).toBe('revoked')
    expect(rowsOf(groups, '.sol')[0]?.[1]).toBe('stopped')
    expect(rowsOf(groups, '.nym')[0]?.[1]).toBe('on')
  })

  it('leave out, and say once in the log, a row the registry will not route: a reserved or malformed name, no publisher', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.localhost', 'https://other.example'), resolver('c', '.com', 'https://third.example'))
    const log = vi.fn()
    const told = new Set<string>()
    expect(nameGroupsOf(source(entries), told, log).map((group) => group.key)).toEqual(['.orv'])
    expect(log).toHaveBeenCalledTimes(2)
    nameGroupsOf(source(entries), told, log)
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('never throw on a row that is not what the registry holds: it is left out, with one line in the log', () => {
    const [good] = seeded(resolver('a', '.orv'))
    const bad = { ...good!, key: 7, id: 'broken' } as unknown as IntegrationEntry
    const worse = new Proxy({ ...good!, id: 'worse' }, { get (target, property) { if (property === 'key') throw new Error('unreadable'); return Reflect.get(target, property) } })
    const log = vi.fn()
    const told = new Set<string>()
    const groups = nameGroupsOf(source([bad, worse as IntegrationEntry, good!]), told, log)
    expect(groups.map((group) => group.key)).toEqual(['.orv'])
    expect(log).toHaveBeenCalledTimes(2)
    nameGroupsOf(source([bad, worse as IntegrationEntry, good!]), told, log)
    expect(log).toHaveBeenCalledTimes(2)
  })
})

describe('the name router follows the registry', () => {
  it('is fed now and at every change, and stops when told to', () => {
    const feed = source(seeded(ENS))
    const router = new NameRouter()
    const stop = followNameRouter(feed, router, () => {})
    expect(router.integrationDomains()).toEqual(['eth', 'orivon'])
    feed.set(seeded(ENS, resolver('a', '.orv')))
    expect(router.integrationDomains()).toEqual(['eth', 'orivon', 'orv'])
    feed.set(seeded(resolver('a', '.orv')))
    expect(router.integrationDomains()).toEqual(['orivon', 'orv'])
    stop()
    feed.set(seeded(ENS))
    expect(router.integrationDomains()).toEqual(['orivon', 'orv'])
  })

  it('tells its listeners only when a set changed: a row switched off above the engine changes no path', () => {
    const [row] = seeded(resolver('a', '.orv'))
    const feed = source([row!])
    const router = new NameRouter()
    followNameRouter(feed, router, () => {})
    const heard = vi.fn()
    router.onChange(heard)
    feed.set([{ ...row!, state: 'off' }])
    expect(heard).not.toHaveBeenCalled()
    feed.set([])
    expect(heard).toHaveBeenCalledTimes(1)
  })
})
