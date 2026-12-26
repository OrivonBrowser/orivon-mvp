// The rows of the groups of name resolvers the verifier host is told of: every group in the person's order, one row for each row of the router, under a handle
// that is not the provider's id, with the name of the row cleaned, its state, the names code it is asked over and the mark of the host's own. The host hears of
// a change only when the list is different, and a handle names its provider only for the list last handed out, and only while its row is on.

import { describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { NameGroup } from '../../../protocols/name-router.js'
import { integrationSourceName } from '../../../protocols/resolution/records.js'
import { MAX_NAME_RESOLVERS } from '../../../protocols/verifier-host/protocol.js'
import type { NameResolverEntry } from '../../../protocols/verifier-host/protocol.js'
import { ENS_PACKET_NAME, ENS_PACKET_PROVIDER, ENS_PACKET_ROW_ID, ensPacketRow } from '../../integrations/tests/ens-packet-row.test-helpers.js'
import { nameResolutionSource } from '../../integrations/tests/ens-row.test-helpers.js'
import { installed, resolverDeclaration, seeded } from '../../integrations/tests/support.js'
import { createNameResolvers } from '../name-resolvers.js'
import { nameGroupsOf } from '../name-router-feed.js'

/** A row the browser ships for a namespace, of the shape the rows of the build once had: only what core still describes is one. */
const [SHIPPED_ROW] = nameResolutionSource() as [NewBuiltIn]
/** What a record's source is called when the row of the ENS package answered it: the row's name as an installed resolver's is shown. */
const ENS_SOURCE = integrationSourceName(ENS_PACKET_NAME)

const resolver = (id: string, namespace: string, origin = 'https://one.example', declaration: Partial<Integration> = {}): ReturnType<typeof installed> =>
  installed({ ...resolverDeclaration(id, [namespace]), ...declaration } as Integration, namespace, origin)

interface Registry { entries: readonly IntegrationEntry[], groups?: readonly NameGroup[], state?: (entry: IntegrationEntry) => 'revoked' | 'stopped' | undefined }

function service (registry: Registry, extra: { log?: (message: string) => void, standsIn?: (id: string) => boolean, carried?: (entry: IntegrationEntry) => boolean, providersOf?: (code: string) => readonly string[] } = {}): { readonly sent: Array<readonly unknown[]>, readonly registry: Registry, readonly resolvers: ReturnType<typeof createNameResolvers> } {
  const sent: Array<readonly unknown[]> = []
  const source = (): Parameters<typeof nameGroupsOf>[0] => ({
    entries: () => registry.entries,
    revocationOf: (entry) => registry.state?.(entry) === 'revoked' ? 'revoked' : undefined,
    grants: { stopped: () => new Set(registry.entries.filter((entry) => registry.state?.(entry) === 'stopped' && entry.principal !== undefined).map((entry) => entry.principal as never)) },
    onChange: () => () => {}
  })
  const told = new Set<string>()
  const resolvers = createNameResolvers({
    groups: () => registry.groups ?? nameGroupsOf(source(), told, () => {}),
    entryOf: (id, key) => registry.entries.find((entry) => entry.id === id && entry.key === key),
    send: (list) => sent.push(list),
    ...(extra.log === undefined ? {} : { log: extra.log }),
    ...(extra.standsIn === undefined ? {} : { standsIn: extra.standsIn }),
    ...(extra.carried === undefined ? {} : { carried: extra.carried }),
    ...(extra.providersOf === undefined ? {} : { providersOf: extra.providersOf })
  })
  return { sent, registry, resolvers }
}

const resolverRows = (list: readonly unknown[]): NameResolverEntry[] => list.filter((entry) => !('kind' in (entry as object))) as NameResolverEntry[]

/** The row of the registry `seeded` made for the resolver named `name`: the registry also holds each group's engine row, which comes first. */
const rowNamed = (entries: readonly IntegrationEntry[], name: string): IntegrationEntry => {
  const row = entries.find((entry) => entry.engine !== true && entry.name === name)
  if (row === undefined) throw new Error(`no row named ${name}`)
  return row
}

describe('the rows of the groups handed to the verifier host', () => {
  it('lists each row of each group once, in the order of the group, the engine row among them, with its namespace', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.orv', 'https://two.example'), resolver('c', '.sol'))
    const list = service({ entries }).resolvers.entries()
    expect(list.map((entry) => [entry.namespace, 'kind' in entry ? entry.kind : entry.name])).toEqual([['.orv', 'A'], ['.orv', 'B'], ['.orv', 'engine'], ['.sol', 'C'], ['.sol', 'engine']])
    expect(new Set(resolverRows(list).map((entry) => entry.handle)).size).toBe(3)
  })

  it('marks the row the suite named as the one the fixture names stand in for, and no other', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.orv', 'https://two.example'))
    const named = rowNamed(entries, 'B')
    const { resolvers } = service({ entries }, { standsIn: (id) => id === named.id })
    expect(resolverRows(resolvers.entries()).map((entry) => [entry.name, entry.standIn === true])).toEqual([['A', false], ['B', true]])
    expect(resolverRows(service({ entries }).resolvers.entries()).some((entry) => entry.standIn !== undefined)).toBe(false)
  })

  it('never hands out the id or the principal of a provider, and a handle names its provider only for the list last handed out', () => {
    const entries = seeded(resolver('a', '.orv'))
    const { resolvers } = service({ entries })
    const [entry] = resolverRows(resolvers.entries())
    expect(JSON.stringify(entry)).not.toContain('https://one.example')
    // At least 120 bits of the digest: no other row's handle can be made to equal one.
    expect(entry?.handle).toMatch(/^r[0-9a-f]{30,31}$/)
    expect(resolvers.routeOf(entry?.handle ?? '')).toEqual({ provider: rowNamed(entries, 'A').principal, namespace: '.orv', code: 'NAMES_0_1' })
    expect(resolvers.routeOf('r000000000000')).toBeUndefined()
  })

  it('carries the state of a row, and gives a handle back only for a row that is on', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.orv', 'https://two.example'), resolver('c', '.orv', 'https://three.example'), resolver('d', '.orv', 'https://four.example'))
    const [off, stopped, revoked] = ['B', 'C', 'D'].map((name) => rowNamed(entries, name)) as [IntegrationEntry, IntegrationEntry, IntegrationEntry]
    const { resolvers } = service({ entries: entries.map((entry) => entry === off ? { ...off, state: 'off' } : entry), state: (entry) => entry === stopped ? 'stopped' : entry === revoked ? 'revoked' : undefined })
    const list = resolvers.entries()
    expect(resolverRows(list).map((entry) => entry.state)).toEqual(['on', 'off', 'stopped', 'revoked'])
    expect(resolverRows(list).map((entry) => resolvers.routeOf(entry.handle) !== undefined)).toEqual([true, false, false, false])
    expect(list.at(-1)).toEqual({ namespace: '.orv', kind: 'engine', state: 'on' })
  })

  it('names the highest names code a row provides, and NAMES_0_1 for a row that lists none', () => {
    const entries = seeded(
      resolver('a', '.orv', 'https://one.example', { codes: ['NAMES_0_1', 'NAMES_0_3'] } as never),
      resolver('b', '.orv', 'https://two.example', { codes: ['NAMES_0_2', 'NAMES_0_1'] } as never),
      resolver('c', '.orv', 'https://three.example')
    )
    const { resolvers } = service({ entries })
    const list = resolverRows(resolvers.entries())
    expect(list.map((entry) => entry.code)).toEqual(['NAMES_0_3', 'NAMES_0_2', 'NAMES_0_1'])
    expect(list.map((entry) => resolvers.routeOf(entry.handle)?.code)).toEqual(['NAMES_0_3', 'NAMES_0_2', 'NAMES_0_1'])
  })

  it('sends the row of the ENS package as the installed resolver it is: asked through its provider over the highest names code it provides, and never marked the host\'s own', () => {
    const entries = seeded(resolver('a', '.eth', 'https://one.example'), ensPacketRow(), resolver('b', '.eth', 'https://two.example'))
    const { resolvers } = service({ entries })
    const list = resolverRows(resolvers.entries())
    expect(list.map((entry) => entry.own === true)).toEqual([false, false, false])
    expect(list.map((entry) => entry.unaskable === true)).toEqual([false, false, false])
    expect(resolvers.routeOf(list[1]?.handle ?? '')).toEqual({ provider: ENS_PACKET_PROVIDER, namespace: '.eth', code: 'NAMES_0_2' })
    expect([...resolvers.names()]).toEqual(['A', ENS_SOURCE, 'B'])
  })

  it('does not mark a resolver as the host\'s own because the browser ships it: another built-in row is sent as a row that cannot be asked, in its place', () => {
    const shipped = { ...SHIPPED_ROW, id: 'builtin:other', key: '.orv', name: 'Shipped' }
    const entries = seeded(resolver('a', '.orv'), shipped, resolver('b', '.orv', 'https://two.example'))
    const { resolvers } = service({ entries })
    const list = resolverRows(resolvers.entries())
    expect(list.map((entry) => entry.name)).toEqual(['A', 'Shipped', 'B'])
    expect(list.map((entry) => entry.unaskable === true)).toEqual([false, true, false])
    expect(list.map((entry) => entry.own === true)).toEqual([false, false, false])
    expect(list.map((entry) => resolvers.routeOf(entry.handle) !== undefined)).toEqual([true, false, true])
    expect([...resolvers.names()]).toEqual(['A', 'B'])
  })

  it('lists the engine row of a group as its own kind with its state, and the engine row is no resolver to credit or ask', () => {
    const entries = seeded(resolver('a', '.orv'))
    const row = rowNamed(entries, 'A')
    const groups: NameGroup[] = [{ key: '.orv', rows: [{ kind: 'integration', id: row.id, state: 'on' }, { kind: 'engine', id: 'engine', state: 'on' }] }, { key: '.sol', rows: [{ kind: 'engine', id: 'engine', state: 'off' }] }, { key: '*', rows: [{ kind: 'engine', id: 'engine', state: 'stopped' }] }]
    const { resolvers } = service({ entries, groups })
    expect(resolvers.entries().filter((entry) => 'kind' in entry)).toEqual([{ namespace: '.orv', kind: 'engine', state: 'on' }, { namespace: '.sol', kind: 'engine', state: 'off' }, { namespace: '*', kind: 'engine', state: 'on' }])
    expect([...resolvers.names()]).toEqual(['A'])
  })

  it('hands the host why a namespace is closed, on its engine row, which is off whatever state the router row names, and tells it again when the reason changes', () => {
    const closed = (reason: string): NameGroup[] => [{ key: '.sol', rows: [{ kind: 'engine', id: 'pending:.sol', state: 'off', closed: reason }] }, { key: '*', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }]
    const registry: Registry = { entries: seeded(), groups: closed('it is being added now') }
    const { resolvers, sent } = service(registry)
    expect(resolvers.entries()).toEqual([{ namespace: '.sol', kind: 'engine', state: 'off', closed: 'it is being added now' }, { namespace: '*', kind: 'engine', state: 'on' }])
    registry.groups = [{ key: '.sol', rows: [{ kind: 'engine', id: 'pending:.sol', state: 'on', closed: 'it is being added now' }] }]
    expect(resolvers.entries()[0], 'a row that says it is closed is never sent on').toMatchObject({ state: 'off', closed: 'it is being added now' })
    registry.groups = closed('its install was refused: node-not-started')
    resolvers.changed()
    expect(sent.at(-1)?.[0]).toEqual({ namespace: '.sol', kind: 'engine', state: 'off', closed: 'its install was refused: node-not-started' })
  })

  it('hands the host that a closed namespace waits for an install under way, only on its closed engine row, and tells it again when the wait ends', () => {
    const closed = (reason: string, waits: boolean): NameGroup[] => [{ key: '.sol', rows: [{ kind: 'engine', id: 'pending:.sol', state: 'off', closed: reason, ...waits ? { waits: true as const } : {} }] }, { key: '*', rows: [{ kind: 'engine', id: 'engine', state: 'on', ...waits ? { waits: true as const } : {} }] }]
    const registry: Registry = { entries: seeded(), groups: closed('it is being added now', true) }
    const { resolvers, sent } = service(registry)
    expect(resolvers.entries()).toEqual([{ namespace: '.sol', kind: 'engine', state: 'off', closed: 'it is being added now', waits: true }, { namespace: '*', kind: 'engine', state: 'on' }])
    registry.groups = closed('its install was refused: node-not-started', false)
    resolvers.changed()
    expect(sent.at(-1)?.[0]).toEqual({ namespace: '.sol', kind: 'engine', state: 'off', closed: 'its install was refused: node-not-started' })
  })

  it('lists the rows of `*` as any other group, asked for any name with a dot', () => {
    const entries = seeded(resolver('a', '.orv'))
    const row = { ...rowNamed(entries, 'A'), key: '*' }
    const { resolvers } = service({ entries: [row], groups: [{ key: '*', rows: [{ kind: 'integration', id: row.id, state: 'on' }] }] })
    const [listed] = resolverRows(resolvers.entries())
    expect(listed?.namespace).toBe('*')
    expect(resolvers.routeOf(listed?.handle ?? '')).toMatchObject({ namespace: '*' })
  })

  it('sends a row the registry no longer holds, and a row that provides no names code, as rows that cannot be asked, saying so once: the group keeps every row the router counts', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('b', '.sol'))
    const log = vi.fn()
    const gone: NameGroup[] = [{ key: '.orv', rows: [{ kind: 'integration', id: 'integration:missing', state: 'on' }, { kind: 'engine', id: 'engine', state: 'on' }] }]
    const missing = service({ entries, groups: gone }, { log }).resolvers.entries()
    expect(missing.map((entry) => ('kind' in entry ? entry.kind : entry.unaskable))).toEqual([true, 'engine'])
    expect(resolverRows(missing).map((entry) => [entry.namespace, entry.state, entry.reaches])).toEqual([['.orv', 'on', false]])
    const unusable = rowNamed(entries, 'B')
    const other = service({ entries: [{ ...unusable, declaration: { ...unusable.declaration, codes: ['ETH_NET_0_1_READONLY'] } as never }], groups: [{ key: '.sol', rows: [{ kind: 'integration', id: unusable.id, state: 'on' }, { kind: 'engine', id: 'engine', state: 'on' }] }] }, { log })
    const [sent] = resolverRows(other.resolvers.entries())
    other.resolvers.entries()
    expect(sent).toMatchObject({ namespace: '.sol', name: 'B', unaskable: true, state: 'on' })
    expect(sent?.code).toBeUndefined()
    expect(other.resolvers.routeOf(sent?.handle ?? '')).toBeUndefined()
    expect(log).toHaveBeenCalledTimes(2)
  })

  it('keeps the state of a row that cannot be asked, so a stopped or revoked one still ends the chain on its own page', () => {
    const entries = seeded({ ...SHIPPED_ROW, id: 'builtin:other', key: '.xyz', name: 'Shipped' })
    const row = entries[0] as IntegrationEntry
    for (const state of ['off', 'stopped', 'revoked'] as const) {
      const { resolvers } = service({ entries, groups: [{ key: '.xyz', rows: [{ kind: 'integration', id: row.id, state }] }] })
      expect(resolverRows(resolvers.entries()).map((entry) => [entry.state, entry.unaskable])).toEqual([[state, true]])
    }
  })

  it('names a row as the person sees it, never as one of Orivon\'s own sources', () => {
    const entries = seeded(
      installed({ ...resolverDeclaration('a', ['.orv']), name: 'Helios' } as Integration, '.orv'),
      installed({ ...resolverDeclaration('b', ['.orv']), name: 'Bad‮Name' } as Integration, '.orv', 'https://two.example')
    )
    expect(resolverRows(service({ entries }).resolvers.entries()).map((entry) => entry.name)).toEqual(['Helios (installed resolver)', 'BadName'])
  })

  it('says a row reaches only when it may open a connection of its own: the codes it uses are asked by their own providers, which check the website', () => {
    const entries = seeded(
      resolver('a', '.a'),
      installed({ ...resolverDeclaration('b', ['.b']), uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'it reads names from Ethereum' }] } as Integration, '.b', 'https://two.example')
    )
    expect(resolverRows(service({ entries }).resolvers.entries()).map((entry) => entry.reaches)).toEqual([false, false])
  })

  it('lists a row that reads the person\'s Ethereum nodes as it lists any other: nothing in it takes a website\'s name off its tunnel, whatever the person chose for Ethereum outside the tunnel', () => {
    const entries = seeded(
      resolver('a', '.a'),
      installed({ ...resolverDeclaration('b', ['.b']), uses: [{ code: 'ETH_NET_0_1_READONLY', why: 'it reads names from Ethereum' }] } as Integration, '.b', 'https://two.example'),
      ensPacketRow()
    )
    expect(resolverRows(service({ entries }).resolvers.entries()).map((entry) => Object.keys(entry).includes('ethereum'))).toEqual([false, false, false])
  })

  it('stops at the most the host takes, saying so once', () => {
    const log = vi.fn()
    const entries = seeded(resolver('a', '.orv'))
    const row = entries[0] as IntegrationEntry
    const groups: NameGroup[] = [{ key: '.orv', rows: Array.from({ length: MAX_NAME_RESOLVERS + 5 }, () => ({ kind: 'engine' as const, id: 'engine', state: 'on' as const })) }, { key: '.sol', rows: [{ kind: 'integration', id: row.id, state: 'on' }] }]
    const { resolvers } = service({ entries, groups }, { log })
    expect(resolvers.entries()).toHaveLength(MAX_NAME_RESOLVERS)
    resolvers.entries()
    expect(log).toHaveBeenCalledTimes(1)
  })

  it('gives the names of the list last handed out, and only those', () => {
    const state: Registry = { entries: seeded(resolver('a', '.orv')) }
    const { resolvers } = service(state)
    expect([...resolvers.names()]).toEqual([])
    resolvers.entries()
    expect([...resolvers.names()]).toEqual(['A'])
    state.entries = seeded(resolver('b', '.orv'))
    resolvers.changed()
    expect([...resolvers.names()]).toEqual(['B'])
  })

  it('tells the host of a change once, and says nothing for a change that is not one, a row\'s state included', () => {
    const state: Registry = { entries: seeded(resolver('a', '.orv')) }
    const { resolvers, sent } = service(state)
    resolvers.entries()
    resolvers.changed()
    expect(sent).toHaveLength(0)
    state.entries = seeded(resolver('a', '.orv'), resolver('b', '.orv', 'https://two.example'))
    resolvers.changed()
    resolvers.changed()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toHaveLength(3)
    state.entries = state.entries.map((entry) => entry.name === 'A' ? { ...entry, state: 'off' } : entry)
    resolvers.changed()
    expect(sent).toHaveLength(2)
    expect((sent[1] as NameResolverEntry[])[0]?.state).toBe('off')
    state.entries = []
    resolvers.changed()
    expect(sent[2]).toEqual([])
  })

  it('tells the host the list again when the providers a listed resolver reads through move, turn off or go, so what it walked or mounted under the old order is dropped, and says nothing for any other provider', () => {
    const state: Registry = { entries: seeded(installed({ ...resolverDeclaration('a', ['.a']), uses: [{ code: 'READ_NET_0_1_READONLY', why: 'it reads names' }] } as Integration, '.a', 'https://one.example')) }
    let providers: Record<string, readonly string[]> = { READ_NET_0_1: ['first', 'second'], OTHER_NET_0_1: ['x'] }
    const { resolvers, sent } = service(state, { providersOf: (code) => providers[code] ?? [] })
    resolvers.entries()
    resolvers.changed()
    expect(sent).toHaveLength(0)
    providers = { ...providers, READ_NET_0_1: ['second', 'first'] }
    resolvers.changed()
    resolvers.changed()
    expect(sent).toHaveLength(1)
    providers = { ...providers, READ_NET_0_1: ['second'] }
    resolvers.changed()
    expect(sent).toHaveLength(2)
    providers = { ...providers, OTHER_NET_0_1: ['y', 'x'] }
    resolvers.changed()
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(resolvers.entries())
  })

  it('does not tell the host again for a move of providers when no listed resolver uses a code', () => {
    const state: Registry = { entries: seeded(resolver('a', '.orv')) }
    let providers: readonly string[] = ['one']
    const { resolvers, sent } = service(state, { providersOf: () => providers })
    resolvers.entries()
    providers = ['two']
    resolvers.changed()
    expect(sent).toHaveLength(0)
  })

  it('maps the handles of a list the host was last told, and none of one it was not', () => {
    const state: Registry = { entries: seeded(resolver('a', '.orv')) }
    const { resolvers } = service(state)
    const first = resolverRows(resolvers.entries())[0]?.handle ?? ''
    state.entries = []
    resolvers.changed()
    expect(resolvers.routeOf(first)).toBeUndefined()
  })
})

describe('whether a name resolver stands for a name', () => {
  const rowOfGroup = (entries: readonly IntegrationEntry[], name: string, key: string): IntegrationEntry => ({ ...rowNamed(entries, name), key })

  it('is true for a name of a group that has a resolver on, which can be asked, above the engine row, and false for a name of a group that has none', () => {
    const { resolvers } = service({ entries: seeded(resolver('a', '.orv')) })
    expect(resolvers.serves('site.orv')).toBe(true)
    expect(resolvers.serves('site.sol')).toBe(false)
    expect(resolvers.serves('127.0.0.1')).toBe(false)
  })

  it('names the resolver it finds for a name, with the codes its declaration uses, and none for a name no resolver stands for', () => {
    const entries = seeded(resolver('a', '.orv'))
    const { resolvers } = service({ entries })
    expect(resolvers.firstFor('site.orv')).toEqual({ provider: rowNamed(entries, 'A').principal, uses: [] })
    expect(resolvers.firstFor('site.sol')).toBeUndefined()
  })

  it('is read from the registry as it is now, before the host was handed any list', () => {
    const state: Registry = { entries: [] }
    const { resolvers } = service(state)
    expect(resolvers.serves('site.orv')).toBe(false)
    state.entries = seeded(resolver('a', '.orv'))
    expect(resolvers.serves('site.orv')).toBe(true)
  })

  it.each([
    ['off', undefined],
    ['stopped', 'stopped' as const],
    ['revoked', 'revoked' as const]
  ])('is false while the only resolver of the group is %s', (what, held) => {
    const entries = seeded(resolver('a', '.orv'))
    const off = what === 'off'
    const { resolvers } = service({ entries: off ? entries.map((entry) => entry.engine === true ? entry : { ...entry, state: 'off' }) : entries, state: () => held })
    expect(resolvers.serves('site.orv')).toBe(false)
  })

  it('is false while the engine row stands above every resolver of the group, and true when it is off or below one', () => {
    const entries = seeded(resolver('a', '.orv'))
    const row = rowNamed(entries, 'A')
    const groupOf = (rows: NameGroup['rows']): NameGroup[] => [{ key: '.orv', rows }]
    const engine = (state: 'on' | 'off') => ({ kind: 'engine' as const, id: 'engine', state })
    const integration = { kind: 'integration' as const, id: row.id, state: 'on' as const }
    expect(service({ entries, groups: groupOf([engine('on'), integration]) }).resolvers.serves('site.orv')).toBe(false)
    expect(service({ entries, groups: groupOf([engine('off'), integration]) }).resolvers.serves('site.orv')).toBe(true)
    expect(service({ entries, groups: groupOf([integration, engine('on')]) }).resolvers.serves('site.orv')).toBe(true)
  })

  it('reads the group of `*` for a name whose domain has no group of its own, and never for one that has', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('w', '.x', 'https://two.example'))
    const wild = rowOfGroup(entries, 'W', '*')
    const orv = rowNamed(entries, 'A')
    const groups: NameGroup[] = [{ key: '.orv', rows: [{ kind: 'integration', id: orv.id, state: 'off' }] }, { key: '*', rows: [{ kind: 'integration', id: wild.id, state: 'on' }] }]
    const { resolvers } = service({ entries: [orv, wild], groups })
    expect(resolvers.serves('site.sol')).toBe(true)
    expect(resolvers.serves('site.orv')).toBe(false)
  })

  describe('a row whose declaration uses a code', () => {
    const reading = (id: string, namespace: string, uses: ReadonlyArray<{ readonly code: string, readonly optional?: boolean }>, origin = 'https://one.example'): ReturnType<typeof installed> =>
      resolver(id, namespace, origin, { uses: uses.map((use) => ({ ...use, why: 'it reads names' })) } as Partial<Integration>)

    it('stands for no name while nothing answers the code, and for the name once a provider does', () => {
      const entries = seeded(reading('a', '.orv', [{ code: 'READ_NET_0_1_READONLY' }]))
      let providers: Record<string, readonly string[]> = {}
      const { resolvers } = service({ entries }, { providersOf: (code) => providers[code] ?? [] })
      expect(resolvers.serves('site.orv')).toBe(false)
      providers = { READ_NET_0_1: ['node'] }
      expect(resolvers.serves('site.orv')).toBe(true)
      providers = { READ_NET_0_1: [] }
      expect(resolvers.serves('site.orv')).toBe(false)
    })

    it('stands for no name when the providers are not asked about at all, and a row that uses nothing stands for its names whatever answers', () => {
      expect(service({ entries: seeded(reading('a', '.orv', [{ code: 'READ_NET_0_1_READONLY' }])) }).resolvers.serves('site.orv')).toBe(false)
      expect(service({ entries: seeded(resolver('a', '.orv')) }, { providersOf: () => [] }).resolvers.serves('site.orv')).toBe(true)
    })

    it('needs a provider for every code it uses, and none for a code it uses optionally', () => {
      const providers: Record<string, readonly string[]> = { READ_NET_0_1: ['node'] }
      const both = [{ code: 'READ_NET_0_1_READONLY' }, { code: 'SEND_NET_0_1' }]
      expect(service({ entries: seeded(reading('a', '.orv', both)) }, { providersOf: (code) => providers[code] ?? [] }).resolvers.serves('site.orv')).toBe(false)
      expect(service({ entries: seeded(reading('a', '.orv', both)) }, { providersOf: () => ['node'] }).resolvers.serves('site.orv')).toBe(true)
      expect(service({ entries: seeded(reading('a', '.orv', [{ code: 'READ_NET_0_1_READONLY' }, { code: 'SEND_NET_0_1', optional: true }])) }, { providersOf: (code) => providers[code] ?? [] }).resolvers.serves('site.orv')).toBe(true)
    })

    it('lets the row below it stand for the name when the row above has no provider for its code', () => {
      const entries = seeded(reading('a', '.orv', [{ code: 'READ_NET_0_1_READONLY' }]), resolver('b', '.orv', 'https://two.example'))
      const { resolvers } = service({ entries }, { providersOf: () => [] })
      expect(resolvers.serves('site.orv')).toBe(true)
      const blind = seeded(reading('a', '.orv', [{ code: 'READ_NET_0_1_READONLY' }]))
      expect(service({ entries: blind }, { providersOf: () => [] }).resolvers.serves('site.orv')).toBe(false)
    })

    it('reads the row of `*` the same way for a name whose domain has no group of its own', () => {
      const entries = seeded(reading('w', '.x', [{ code: 'READ_NET_0_1_READONLY' }]))
      const wild = rowOfGroup(entries, 'W', '*')
      const groups: NameGroup[] = [{ key: '*', rows: [{ kind: 'integration', id: wild.id, state: 'on' }] }]
      let providers: readonly string[] = []
      const { resolvers } = service({ entries: [wild], groups }, { providersOf: () => providers })
      expect(resolvers.serves('site.sol')).toBe(false)
      providers = ['node']
      expect(resolvers.serves('site.sol')).toBe(true)
    })
  })

  it('is false for a row that cannot be asked, which ends the chain in its place', () => {
    const entries = seeded(resolver('a', '.orv'))
    const { resolvers } = service({ entries: [], groups: [{ key: '.orv', rows: [{ kind: 'integration', id: rowNamed(entries, 'A').id, state: 'on' }] }] }, { log: () => {} })
    expect(resolvers.serves('site.orv')).toBe(false)
  })
})

describe('the rows of a registry that holds the row of the ENS package beside installed ones', () => {
  it('hands the host the whole group of `.eth` in the person\'s order, the row of the ENS package wherever it stands', () => {
    const entries = seeded(ensPacketRow(), resolver('a', '.eth', 'https://one.example'))
    const above = entries.map((entry) => entry.id === ENS_PACKET_ROW_ID ? { ...entry, order: 1 } : { ...entry, order: 0 })
    const list = resolverRows(service({ entries: above }).resolvers.entries())
    expect(list.map((entry) => entry.name)).toEqual(['A', ENS_SOURCE])
    expect(list.map((entry) => entry.own === true)).toEqual([false, false])
  })
})

describe('the row a handle stands for, as main names it to the trust of a page', () => {
  it('is the registry id of the row and the name the person reads it under, for an installed row and for the row of the ENS package, and none for a handle never handed out', () => {
    const entries = seeded(ensPacketRow(), resolver('a', '.eth', 'https://one.example'))
    const { resolvers } = service({ entries })
    const rows = resolverRows(resolvers.entries())
    const packet = rows.find((entry) => entry.name === ENS_SOURCE)
    const installedRow = rows.find((entry) => entry.name !== ENS_SOURCE)
    expect(resolvers.rowOf(packet?.handle ?? '')).toEqual({ row: ENS_PACKET_ROW_ID, name: ENS_SOURCE })
    expect(resolvers.rowOf(installedRow?.handle ?? '')).toEqual({ row: rowNamed(entries, 'A').id, name: 'A' })
    expect(resolvers.rowOf('r000000000000')).toBeUndefined()
  })

  it('names an installed row as its list does, never as one of the rows Orivon ships', () => {
    const entries = seeded(resolver('a', '.orv', 'https://one.example', { name: "Orivon's ENS resolver" }))
    const { resolvers } = service({ entries })
    const [row] = resolverRows(resolvers.entries())
    expect(resolvers.rowOf(row?.handle ?? '')?.name).toBe(row?.name)
    expect(resolvers.rowOf(row?.handle ?? '')?.name).not.toBe("Orivon's ENS resolver")
  })

  it('is one row of each group it is in, so the handle of a row in two groups names the same row', () => {
    const entries = seeded(resolver('a', '.orv'), resolver('a', '.sol'))
    const { resolvers } = service({ entries })
    const handles = resolverRows(resolvers.entries()).map((entry) => resolvers.rowOf(entry.handle)?.row)
    expect(handles).toHaveLength(2)
    expect(handles.every((row) => row !== undefined)).toBe(true)
  })

  it('names a row only for the list last handed out: a row removed since is none', () => {
    const state: Registry = { entries: seeded(resolver('a', '.orv')) }
    const { resolvers } = service(state)
    const first = resolverRows(resolvers.entries())[0]?.handle ?? ''
    expect(resolvers.rowOf(first)).toBeDefined()
    state.entries = []
    resolvers.changed()
    expect(resolvers.rowOf(first)).toBeUndefined()
  })

  it('names a row that is off, which answered before the person turned it off and still shows a page', () => {
    const entries = seeded(resolver('a', '.orv'))
    const off = entries.map((entry) => entry.name === 'A' ? { ...entry, state: 'off' as const } : entry)
    const { resolvers } = service({ entries: off })
    const [row] = resolverRows(resolvers.entries())
    expect(resolvers.rowOf(row?.handle ?? '')?.name).toBe('A')
  })
})

describe('whether the row a handle stands for is of a package the build carries', () => {
  it('is true for the rows the build\'s list pairs with a package, false for an installed one and for a handle never handed out, and is read at each call', () => {
    const entries = seeded(ensPacketRow(), resolver('a', '.eth', 'https://one.example'))
    let listed = false
    const { resolvers } = service({ entries }, { carried: (entry) => listed && entry.id === ENS_PACKET_ROW_ID })
    const rows = resolverRows(resolvers.entries())
    const packet = rows.find((entry) => entry.name === ENS_SOURCE)?.handle ?? ''
    const installedRow = rows.find((entry) => entry.name !== ENS_SOURCE)?.handle ?? ''
    expect([resolvers.carried(packet), resolvers.carried(installedRow), resolvers.carried('r000000000000')]).toEqual([false, false, false])
    listed = true
    expect([resolvers.carried(packet), resolvers.carried(installedRow), resolvers.carried('r000000000000')]).toEqual([true, false, false])
  })

  it('is false for every row when the build gives no list', () => {
    const { resolvers } = service({ entries: seeded(ensPacketRow()) })
    for (const row of resolverRows(resolvers.entries())) expect(resolvers.carried(row.handle)).toBe(false)
  })
})

describe('a resolver the build carries that opens a connection of its own', () => {
  it('is told apart from one that opens none, by its handle and by its registry id, and is never so for an installed one', () => {
    const reaching = { capabilities: { net: { https: { connect: ['names.example:443'] } } } }
    const entries = seeded(ensPacketRow(), resolver('a', '.eth', 'https://one.example', reaching), resolver('b', '.eth', 'https://two.example', reaching))
    const { resolvers } = service({ entries }, { carried: (entry) => entry.id === ENS_PACKET_ROW_ID || entry.origin === 'https://one.example' })
    const own = rowNamed(entries, 'A')
    const installedRow = rowNamed(entries, 'B')
    const carried = resolverRows(resolvers.entries()).map((row) => [resolvers.rowOf(row.handle)?.row, resolvers.carried(row.handle)])
    expect(Object.fromEntries(carried)).toEqual({ [ENS_PACKET_ROW_ID]: true, [own.id]: 'own-word', [installedRow.id]: false })
    expect(resolvers.heldRow(own.id)).toMatchObject({ carried: 'own-word' })
    expect(resolvers.heldRow(installedRow.id)).toMatchObject({ carried: false })
  })
})

describe('the row a pin records as the resolver that said a name', () => {
  it('is found by the registry id, with whether the build carries its package, for a resolver the build carries and for an installed one alike', () => {
    const entries = seeded(ensPacketRow(), resolver('a', '.eth', 'https://one.example'))
    const { resolvers } = service({ entries }, { carried: (entry) => entry.id === ENS_PACKET_ROW_ID })
    expect(resolvers.heldRow(ENS_PACKET_ROW_ID)).toEqual({ row: ENS_PACKET_ROW_ID, name: ENS_SOURCE, carried: true })
    const installedRow = rowNamed(entries, 'A')
    expect(resolvers.heldRow(installedRow.id)).toEqual({ row: installedRow.id, name: 'A', carried: false })
  })

  it('is none for a row the registry no longer holds, and answers before the host was handed any list and as the registry is now', () => {
    const state: Registry = { entries: seeded(resolver('a', '.eth', 'https://one.example')) }
    const { resolvers } = service(state)
    const id = rowNamed(state.entries, 'A').id
    expect(resolvers.heldRow(id)).toMatchObject({ row: id })
    expect(resolvers.heldRow('https://gone.example#names')).toBeUndefined()
    state.entries = []
    expect(resolvers.heldRow(id)).toBeUndefined()
  })

  it('is held while the person has turned the row off, as the row of a record it chose is', () => {
    const entries = seeded(resolver('a', '.eth', 'https://one.example'))
    const off = entries.map((entry) => entry.name === 'A' ? { ...entry, state: 'off' as const } : entry)
    expect(service({ entries: off }).resolvers.heldRow(rowNamed(entries, 'A').id)?.name).toBe('A')
  })
})
