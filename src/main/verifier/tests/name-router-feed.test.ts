import { describe, expect, it, vi } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { LOCAL_NETWORK_TOP_LEVELS } from '../../../protocols/reserved-names.js'
import { NameRouter } from '../../../protocols/name-router.js'
import type { NameGroup, NameRow } from '../../../protocols/name-router.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { builtIn, installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { followNameRouter, nameGroupsOf } from '../name-router-feed.js'
import type { FoundSource, NameRouterSource } from '../name-router-feed.js'
import { createPendingResolvers, pendingRowId } from '../pending-resolvers.js'
import type { PendingPacket } from '../pending-resolvers.js'
import type { FoundDomain } from '../../../protocols/found-domains.js'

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

/** The installed rows of `entries`, as the installs made them: each install also gave its group the engine row. */
const installedRows = (entries: readonly IntegrationEntry[]): IntegrationEntry[] => entries.filter((entry) => !entry.builtIn)

describe('the groups of the name router', () => {
  it('are the registry\'s name resolvers grouped by namespace, in the person\'s order, a built-in row among them like any', () => {
    const entries = seeded(ENS, resolver('a', '.orv'), resolver('b', '.orv', 'https://other.example'), resolver('c', '.sol'))
    const groups = nameGroupsOf(source(entries), new Set(), () => {})
    expect(groups.map((group) => group.key).sort()).toEqual(['.eth', '.orv', '.sol'])
    expect(rowsOf(groups, '.eth')).toEqual([['builtin:ens', 'on']])
    expect(rowsOf(groups, '.orv').map(([id]) => id.split('#')[1] ?? id)).toEqual(['a', 'b', 'builtin:chromium-orv'])
    expect(groups.flatMap((group) => group.rows).filter((row) => row.kind === 'engine').map((row) => row.id).sort()).toEqual(['builtin:chromium-orv', 'builtin:chromium-sol'])
  })

  it('send the engine row of each group where the person put it, with its state, and the group of every other name', () => {
    const [a] = installedRows(seeded(engineRowOf('*'), engineRowOf('.com'), resolver('a', '.com')))
    const entries = seeded(engineRowOf('*'), engineRowOf('.com'), resolver('a', '.com'))
    const groups = nameGroupsOf(source(entries.map((entry) => entry.id === 'builtin:chromium' ? { ...entry, state: 'off' as const } : entry)), new Set(), () => {})
    expect(groups.map((group) => group.key).sort()).toEqual(['*', '.com'])
    expect(rowsOf(groups, '*')).toEqual([['builtin:chromium', 'off']])
    expect(rowsOf(groups, '.com').map(([id]) => id.split('#')[1] ?? id)).toEqual(['builtin:chromium-com', 'a'])
    expect(a?.id).toBe('https://site.example#a')
  })

  it('follow the order of the rows, not the order they are listed in', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.orv', 'https://other.example'))
    const reversed = entries.map((entry) => entry.key === '.orv' && !entry.builtIn ? { ...entry, order: entry.order === 0 ? 1 : 0 } : entry)
    expect(rowsOf(nameGroupsOf(source(reversed), new Set(), () => {}), '.orv').map(([id]) => id.split('#')[1] ?? id)).toEqual(['b', 'a', 'builtin:chromium-orv'])
  })

  it('leave to the engine what an integration a resolver reads through must dial to answer it, however many steps away', () => {
    const node = builtIn('node', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'], uses: [{ code: 'BTC_NET_0_1' }] })
    const behind = builtIn('behind', 'network-node', 'BTC_NET_0_1', { provides: ['BTC_NET_0_1'] })
    const apart = builtIn('apart', 'network-node', 'SOL_NET_0_1', { provides: ['SOL_NET_0_1'] })
    const every = builtIn('every', 'name-resolution', '*', { provides: ['NAMES_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }] })
    const router = new NameRouter()
    router.setGroups(nameGroupsOf(source(seeded(every, node, behind, apart, engineRowOf('*'))), new Set(), () => {}))
    expect(['every', 'node', 'behind', 'apart'].map((name) => router.asksWithEngine('rpc.example.com', `builtin:${name}`))).toEqual([true, true, true, false])
  })

  it('leave out every row that is not a name resolver', () => {
    const entries = seeded(ENS, builtIn('node', 'network-node', 'ETH_NET_0_1_READONLY'))
    expect(nameGroupsOf(source(entries), new Set(), () => {}).map((group) => group.key)).toEqual(['.eth'])
  })

  it('read a row as on or off by its state, and an asking row as on', () => {
    const [row] = installedRows(seeded(resolver('a', '.orv')))
    const read = (state: IntegrationEntry['state']): string | undefined => rowsOf(nameGroupsOf(source([{ ...row!, state }]), new Set(), () => {}), '.orv')[0]?.[1]
    expect(read('on')).toBe('on')
    expect(read('off')).toBe('off')
    expect(read('ask')).toBe('on')
  })

  it('read a row as revoked when the revocation list names it, whatever its state, and a row of a stopped integration as stopped', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.sol', 'https://other.example'), resolver('c', '.nym', 'https://third.example'))
    const [a, b, c] = installedRows(entries)
    const groups = nameGroupsOf(source([{ ...a!, state: 'off' }, b!, c!], { revoked: (entry) => entry.id === a!.id ? 'It was withdrawn.' : undefined, stopped: new Set([b!.principal!]) }), new Set(), () => {})
    expect(rowsOf(groups, '.orv')[0]?.[1]).toBe('revoked')
    expect(rowsOf(groups, '.sol')[0]?.[1]).toBe('stopped')
    expect(rowsOf(groups, '.nym')[0]?.[1]).toBe('on')
  })

  it('mark a row that cannot answer an address: the host\'s own ENS row and a resolver that provides no NAMES_0_3, never the engine row or a resolver that does', () => {
    const entries = seeded(ENS, resolver('plain', '.orv'), installed({ ...resolverDeclaration('addresses', ['.orv']), codes: ['NAMES_0_1', 'NAMES_0_3'] } as never, '.orv', 'https://other.example'))
    const groups = nameGroupsOf(source(entries), new Set(), () => {})
    const noAddress = (key: string): Array<[string, boolean]> => (groups.find((group) => group.key === key)?.rows ?? []).map((row) => [row.id.split('#')[1] ?? row.id, row.noAddress === true])
    expect(noAddress('.eth')).toEqual([['builtin:ens', true]])
    expect(noAddress('.orv')).toEqual([['plain', true], ['addresses', false], ['builtin:chromium-orv', false]])
  })

  it('leave out, and say once in the log, a row the registry will not route: a reserved or malformed name, no publisher, and the engine row of such a group', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.localhost', 'https://other.example'), resolver('c', '.uk', 'https://third.example'), resolver('d', '.com', 'https://fourth.example'))
    const log = vi.fn()
    const told = new Set<string>()
    expect(nameGroupsOf(source(entries), told, log).map((group) => group.key)).toEqual(['.orv', '.com'])
    expect(log).toHaveBeenCalledTimes(4)
    nameGroupsOf(source(entries), told, log)
    expect(log).toHaveBeenCalledTimes(4)
  })

  it('never throw on a row that is not what the registry holds: it is left out, with one line in the log', () => {
    const [good] = installedRows(seeded(resolver('a', '.orv')))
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

  it('attributes an address answer to the rows that can give one, and to none of the resolvers that answer content alone', () => {
    const entries = seeded(resolver('plain', '.orv'), installed({ ...resolverDeclaration('addresses', ['.orv']), codes: ['NAMES_0_1', 'NAMES_0_3'] } as never, '.orv', 'https://other.example'))
    const router = new NameRouter()
    followNameRouter(source(entries), router, () => {})
    router.record('shop.orv', 'address', undefined)
    expect(router.answeredBy('shop.orv', undefined).map((id) => id.split('#')[1])).toEqual(['addresses'])
  })

  it('tells its listeners only when a set changed: a row switched off above the engine changes no path', () => {
    const entries = seeded(resolver('a', '.orv'))
    const feed = source(entries)
    const router = new NameRouter()
    followNameRouter(feed, router, () => {})
    const heard = vi.fn()
    router.onChange(heard)
    feed.set(entries.map((entry) => entry.builtIn ? entry : { ...entry, state: 'off' as const }))
    expect(heard).not.toHaveBeenCalled()
    feed.set([])
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

const foundRecord = (domain: string, state: FoundDomain['state'] = 'on'): FoundDomain => ({ domain, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state })

function foundSource (initial: readonly FoundDomain[]): FoundSource & { set: (next: readonly FoundDomain[]) => void } {
  let current = initial
  const listeners = new Set<() => void>()
  return { list: () => current, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }, set: (next) => { current = next; for (const listener of [...listeners]) listener() } }
}

/** Every other name asks one resolver, which the person put above the engine. */
function everyOtherNameAsksAResolver (): readonly IntegrationEntry[] {
  const entries = seeded(engineRowOf('*'), resolver('a', '*'))
  const rows = entries.filter((entry) => entry.key === '*')
  return entries.map((entry) => entry.key !== '*' ? entry : { ...entry, order: rows.length - 1 - rows.indexOf(entry) })
}

describe('the domains found for a proxy', () => {
  it('are a group of their own, the engine row alone with the domain\'s state, for each that no group of the registry names', () => {
    const groups = nameGroupsOf(source(seeded(ENS)), new Set(), () => {}, [foundRecord('.tunnelled'), foundRecord('.other-tld', 'off')])
    expect(groups.map((group) => group.key).sort()).toEqual(['.eth', '.other-tld', '.tunnelled'])
    expect(groups.find((group) => group.key === '.tunnelled')?.rows).toEqual([{ kind: 'engine', id: 'found:.tunnelled', state: 'on' }])
    expect(groups.find((group) => group.key === '.other-tld')?.rows).toEqual([{ kind: 'engine', id: 'found:.other-tld', state: 'off' }])
  })

  it('give way to a group the registry has for the same domain, whose rows decide, and the record stays', () => {
    const groups = nameGroupsOf(source(seeded(resolver('a', '.tunnelled'))), new Set(), () => {}, [foundRecord('.tunnelled')])
    expect(groups.map((group) => group.key)).toEqual(['.tunnelled'])
    expect(rowsOf(groups, '.tunnelled').map(([id]) => id.split('#')[1] ?? id)).toEqual(['a', 'builtin:chromium-tunnelled'])
  })

  it('are fed to a group of a resolver the registry left out, which takes no part', () => {
    const groups = nameGroupsOf(source(seeded(resolver('a', '.localhost'))), new Set(), () => {}, [foundRecord('.localhost')])
    expect(groups.map((group) => group.key)).toEqual(['.localhost'])
  })

  it('take the engine path whatever a resolver above the engine in every other name would ask: no resolver is asked about a found name', () => {
    const router = new NameRouter()
    followNameRouter(source(everyOtherNameAsksAResolver()), router, () => {}, foundSource([foundRecord('.tunnelled')]))
    expect(router.pathOf('shop.example.com'), 'a name no group names goes to the resolver').toBe('integration')
    expect(router.pathOf('shop.tunnelled')).toBe('engine')
    expect(router.engineDomains()).toEqual(['tunnelled', ...LOCAL_NETWORK_TOP_LEVELS].sort())
    router.record('shop.tunnelled', 'address', undefined)
    expect(router.answeredBy('shop.tunnelled', undefined), 'an address it gave would be no resolver\'s').toEqual([])
  })

  it('open nowhere when switched off: the group is the engine row alone, off, which the router keeps on the integration path with nothing above it to answer', () => {
    const router = new NameRouter()
    followNameRouter(source(seeded(ENS)), router, () => {}, foundSource([foundRecord('.tunnelled', 'off')]))
    expect(router.pathOf('shop.tunnelled')).toBe('integration')
    expect(router.integrationDomains()).toContain('tunnelled')
    expect(router.engineDomains()).toEqual([])
    router.record('shop.tunnelled', 'address', undefined)
    expect(router.answeredBy('shop.tunnelled', undefined), 'no row is asked').toEqual([])
  })

  it('reach the router at every change of the record, as the registry\'s do, and stop when told to', () => {
    const found = foundSource([])
    const router = new NameRouter()
    const stop = followNameRouter(source(seeded(ENS)), router, () => {}, found)
    expect(router.pathOf('shop.tunnelled')).toBe('engine')
    expect(router.engineDomains()).toEqual([])
    found.set([foundRecord('.tunnelled')])
    expect(router.engineDomains()).toEqual(['tunnelled'])
    found.set([foundRecord('.tunnelled', 'off')])
    expect(router.engineDomains()).toEqual([])
    expect(router.integrationDomains()).toEqual(['eth', 'orivon', 'tunnelled'])
    found.set([])
    expect(router.integrationDomains()).toEqual(['eth', 'orivon'])
    stop()
    found.set([foundRecord('.tunnelled')])
    expect(router.engineDomains()).toEqual([])
  })

  it('are told to the rows listeners when a record is forgotten, so the connections kept open for its names are closed', () => {
    const found = foundSource([foundRecord('.tunnelled')])
    const router = new NameRouter()
    followNameRouter(source(seeded(ENS)), router, () => {}, found)
    const heard = vi.fn()
    router.onRowsChange(heard)
    found.set([])
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

/** A listed resolver for `namespace` that is being added now. */
const waiting = (namespace: string, extra: Partial<PendingPacket> = {}): PendingPacket => ({ namespace, origin: 'https://packet.example', state: 'installing', reason: 'it is being added now', ...extra })

describe('the namespaces of the resolvers a build is still adding', () => {
  it('fall to the engine of every other name when nothing closes them: the lookup a resolver should have answered goes to DNS', () => {
    const router = new NameRouter()
    followNameRouter(source(seeded(engineRowOf('*'))), router, () => {})
    expect(router.pathOf('shop.eth')).toBe('engine')
  })

  it('are closed until the resolver\'s row is in the registry: no name under one opens, and none reaches DNS', () => {
    const feed = source(seeded(engineRowOf('*')))
    const pending = createPendingResolvers()
    pending.set([waiting('.eth'), waiting('.og')])
    const router = new NameRouter()
    followNameRouter(feed, router, () => {}, undefined, pending)
    for (const host of ['shop.eth', 'shop.og', 'a.b.eth']) {
      expect(router.pathOf(host), host).toBe('integration')
      router.record(host, 'address', undefined)
      expect(router.answeredBy(host, undefined), `${host} asks no row`).toEqual([])
    }
    expect(router.pathOf('shop.example.com'), 'every other name keeps its path').toBe('engine')
    expect(nameGroupsOf(feed, new Set(), () => {}, [], [waiting('.eth')]).find((group) => group.key === '.eth')?.rows).toEqual([{ kind: 'engine', id: pendingRowId('.eth'), state: 'off', closed: 'it is being added now', waits: true }])
  })

  it('open as the registry says once the resolver is added, and when the list ends, and `*` is never closed', () => {
    const feed = source(seeded(engineRowOf('*')))
    const pending = createPendingResolvers()
    pending.set([waiting('.eth'), waiting('*')])
    const router = new NameRouter()
    followNameRouter(feed, router, () => {}, undefined, pending)
    expect(router.pathOf('shop.example.com')).toBe('engine')
    expect(router.pathOf('shop.eth')).toBe('integration')
    // The resolver's row arrives while the namespace is still listed: the registry's group answers, with the engine row the install gave it.
    feed.set(seeded(engineRowOf('*'), engineRowOf('.eth'), resolver('names', '.eth')))
    expect(rowsOf(nameGroupsOf(feed, new Set(), () => {}, [], [waiting('.eth')]), '.eth').map(([id]) => id.split('#')[1] ?? id)).toEqual(['names', 'builtin:chromium-eth'])
    expect(router.pathOf('shop.eth')).toBe('integration')
    // The list is the install's, told as each pass ends, so a namespace stays closed only until then.
    feed.set(seeded(engineRowOf('*')))
    expect(router.pathOf('shop.eth'), 'still listed').toBe('integration')
    pending.set([])
    expect(router.pathOf('shop.eth')).toBe('engine')
  })

  it('stay closed with a second resolver for the namespace: its group keeps the resolver\'s row, and its own engine row is the closed one', () => {
    const feed = source(seeded(engineRowOf('*'), engineRowOf('.eth'), resolver('names', '.eth')))
    const pending = createPendingResolvers()
    pending.set([waiting('.eth', { state: 'given-up', reason: 'it could not be installed' })])
    const group = nameGroupsOf(feed, new Set(), () => {}, [], pending.packets()).find((each) => each.key === '.eth')
    expect(group?.rows.map((row) => [row.kind, row.id.split('#')[1] ?? row.id, row.state, row.kind === 'engine' ? row.closed : undefined])).toEqual([
      ['integration', 'names', 'on', undefined],
      ['engine', 'builtin:chromium-eth', 'off', 'it could not be installed']
    ])
    const router = new NameRouter()
    followNameRouter(feed, router, () => {}, undefined, pending)
    expect(router.pathOf('shop.eth')).toBe('integration')
  })

  it('send nothing to DNS when the second resolver is switched off, or does not hold the name', () => {
    const entries = seeded(engineRowOf('*'), engineRowOf('.eth'), resolver('names', '.eth'))
    const [second] = installedRows(entries)
    const feed = source(entries)
    const pending = createPendingResolvers()
    pending.set([waiting('.eth')])
    const router = new NameRouter()
    followNameRouter(feed, router, () => {}, undefined, pending)
    for (const state of ['on', 'off'] as const) {
      feed.set(entries.map((entry) => entry.id === second?.id ? { ...entry, state } : entry))
      router.record('shop.eth', 'address', undefined)
      expect(router.pathOf('shop.eth'), state).toBe('integration')
      expect(router.answeredBy('shop.eth', undefined).filter((id) => id.startsWith('builtin:chromium')), `${state}: no engine row is asked`).toEqual([])
    }
    expect(router.pathOf('shop.example.com'), 'every other name keeps its path').toBe('engine')
  })

  it('open a namespace a second resolver holds when the person placed the engine row above the resolver not added, and never close \'*\'', () => {
    const entries = seeded(engineRowOf('*'), engineRowOf('.eth'), resolver('names', '.eth'))
    const placed = nameGroupsOf(source(entries), new Set(), () => {}, [], [waiting('.eth', { engineFirst: true })]).find((group) => group.key === '.eth')
    expect(placed?.rows.find((row) => row.kind === 'engine')).toMatchObject({ id: 'builtin:chromium-eth', state: 'on' })
    expect(placed?.rows.find((row) => row.kind === 'engine')?.closed).toBeUndefined()
    const other = nameGroupsOf(source(entries), new Set(), () => {}, [], [waiting('*')]).find((group) => group.key === '*')
    expect(other?.rows.find((row) => row.kind === 'engine')?.closed).toBeUndefined()
  })

  it('are not closed twice when a domain found for a proxy is the same', () => {
    const groups = nameGroupsOf(source(seeded(engineRowOf('*'))), new Set(), () => {}, [foundRecord('.eth')], [waiting('.eth')])
    expect(groups.filter((group) => group.key === '.eth')).toHaveLength(1)
  })

  it('say why a closed namespace is closed, on its engine row, from the reasons of the resolvers it waits for, each once', () => {
    const feed = source(seeded(engineRowOf('*')))
    const rows = nameGroupsOf(feed, new Set(), () => {}, [], [
      waiting('.eth', { state: 'given-up', reason: 'its install was refused: node-not-started' }),
      waiting('.eth', { origin: 'https://other.example', state: 'refused', reason: 'its install was refused: node-not-started' }),
      waiting('.eth', { origin: 'https://third.example', reason: 'it is being added now' })
    ]).find((group) => group.key === '.eth')?.rows
    expect(rows).toEqual([{ kind: 'engine', id: pendingRowId('.eth'), state: 'off', closed: 'its install was refused: node-not-started; it is being added now', waits: true }])
  })

  it('tell a name under a closed namespace to wait only while an install for it is under way: a refused, given up, unreadable or private one is refused at once', () => {
    const feed = source(seeded(engineRowOf('*'), engineRowOf('.eth'), resolver('names', '.eth')))
    const engine = (packets: PendingPacket[], namespace = '.eth'): NameRow | undefined => nameGroupsOf(source(seeded(engineRowOf('*'))), new Set(), () => {}, [], packets).find((group) => group.key === namespace)?.rows.find((row) => row.kind === 'engine')
    expect(engine([waiting('.eth')])).toMatchObject({ state: 'off', closed: 'it is being added now', waits: true })
    for (const state of ['refused', 'given-up', 'unreadable', 'private'] as const) {
      const row = engine([waiting('.eth', { state, reason: 'its install was refused: node-not-started' })])
      expect(row, state).toMatchObject({ state: 'off', closed: 'its install was refused: node-not-started' })
      expect(row, state).not.toHaveProperty('waits')
    }
    expect(engine([waiting('.eth', { state: 'refused' }), waiting('.eth', { origin: 'https://second.example' })]), 'one of two installs still under way').toHaveProperty('waits', true)
    expect(engine([waiting('.eth', { engineFirst: true })]), 'the engine row placed above the resolver opens it').toEqual({ kind: 'engine', id: pendingRowId('.eth'), state: 'on' })
    // A second resolver's group has its own engine row shut the same way.
    const second = nameGroupsOf(feed, new Set(), () => {}, [], [waiting('.eth')]).find((group) => group.key === '.eth')?.rows.find((row) => row.kind === 'engine')
    expect(second).toMatchObject({ state: 'off', closed: 'it is being added now', waits: true })
    const refused = nameGroupsOf(feed, new Set(), () => {}, [], [waiting('.eth', { state: 'refused' })]).find((group) => group.key === '.eth')?.rows.find((row) => row.kind === 'engine')
    expect(refused).not.toHaveProperty('waits')
  })

  it('cut a reason to what a page line takes, and give one for a resolver that gave none', () => {
    const feed = source(seeded(engineRowOf('*')))
    const long = nameGroupsOf(feed, new Set(), () => {}, [], [waiting('.eth', { reason: 'x'.repeat(1000) })]).find((group) => group.key === '.eth')?.rows[0]
    expect(long?.closed).toHaveLength(300)
    const none = nameGroupsOf(feed, new Set(), () => {}, [], [waiting('.eth', { reason: '' })]).find((group) => group.key === '.eth')?.rows[0]
    expect(none?.closed).toBe('it has not been added')
  })

  it('open a closed namespace to the engine path only when the person placed the engine row above the resolver, and then say nothing of a closure', () => {
    const feed = source(seeded(engineRowOf('*')))
    const pending = createPendingResolvers()
    pending.set([waiting('.eth', { state: 'given-up', reason: 'it could not be installed' })])
    const router = new NameRouter()
    followNameRouter(feed, router, () => {}, undefined, pending)
    expect(router.pathOf('shop.eth'), 'given up and not placed').toBe('integration')
    pending.set([waiting('.eth', { state: 'given-up', reason: 'it could not be installed', engineFirst: true })])
    expect(router.pathOf('shop.eth')).toBe('engine')
    expect(nameGroupsOf(feed, new Set(), () => {}, [], pending.packets()).find((group) => group.key === '.eth')?.rows).toEqual([{ kind: 'engine', id: pendingRowId('.eth'), state: 'on' }])
    pending.set([waiting('.eth', { state: 'given-up', reason: 'it could not be installed' })])
    expect(router.pathOf('shop.eth'), 'taken back').toBe('integration')
  })
})
