// The groups of Name resolution for the name resolvers the build lists and the profile has not added: one group for each namespace no registry group holds, a row for each resolver (where it stands, why,
// Try again) and the engine row, ordered like any group's; the placing and Try again are changes to the record of those resolvers, and a private window shows the rows and changes nothing.
import { describe, expect, it, vi } from 'vitest'
import { pendingPacketRowId, pendingRowId } from '../../verifier/pending-resolvers.js'
import type { PendingPacket } from '../../verifier/pending-resolvers.js'
import type { PageGroup, PageList } from '../page-rows.js'
import { pendingCommands } from '../pending-rows.js'
import type { ResolverRows } from '../pending-rows.js'

const ORIGIN = 'https://packet.example'
const packet = (namespace: string, extra: Partial<PendingPacket> = {}): PendingPacket => ({ namespace, origin: ORIGIN, state: 'given-up', reason: 'it could not be installed', ...extra })
const group = (key: string): PageGroup => ({ type: 'name-resolution', key, kind: 'ordered', keepsDefault: false, heading: key, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in' })
const LIST: PageList = { rows: [], groups: [group('.com'), group('*')], gaps: [] }

function setup (packets: readonly PendingPacket[], privateSession = false, tryAgain: ResolverRows['tryAgain'] = async () => 'done') {
  const place = vi.fn(async (_namespace: string, _first: boolean) => true)
  const source: ResolverRows = { packets: () => packets, place, tryAgain: vi.fn(tryAgain) }
  return { place, source, commands: pendingCommands({ privateSession }, () => source) }
}

describe('the groups of the resolvers not added', () => {
  it('make a group of the namespace, after the namespaces\' groups and before every other name, with the resolver\'s row above the engine row', () => {
    const { commands } = setup([packet('.eth')])
    const list = commands.withGroups(LIST)
    expect(list.groups.map((each) => each.key)).toEqual(['.com', '.eth', '*'])
    expect(list.groups[1]).toMatchObject({ type: 'name-resolution', key: '.eth', kind: 'ordered', heading: 'Names ending .eth', canGoBack: false })
    expect(list.rows.map(({ id, key, order, state, engine }) => [id, key, order, state, engine])).toEqual([
      [pendingPacketRowId(ORIGIN), '.eth', 0, 'off', undefined],
      [pendingRowId('.eth'), '.eth', 1, 'off', true]
    ])
  })

  it('say where the resolver stands, why, and whether Try again is offered: for a refusal and a give-up, not while it is being added', () => {
    for (const [state, canTryAgain] of [['refused', true], ['given-up', true], ['installing', false], ['private', false]] as const) {
      const row = setup([packet('.eth', { state, reason: 'a reason' })]).commands.withGroups(LIST).rows[0]
      expect(row?.pending, state).toEqual({ kind: 'resolver', state, reason: 'a reason', canTryAgain })
    }
  })

  it('name the resolver by the site the build lists it under, and the status column by its state alone', () => {
    const row = setup([packet('.eth', { state: 'refused', reason: 'its install was refused: node-not-started' })]).commands.withGroups(LIST).rows[0]
    expect(row).toMatchObject({ name: 'Name resolver from packet.example', builtIn: true, health: { status: 'off', reason: 'Refused' } })
  })

  it('put the engine row first, on, once the person placed it above the resolver', () => {
    const list = setup([packet('.eth', { engineFirst: true })]).commands.withGroups(LIST)
    expect(list.rows.map(({ id, order, state }) => [id, order, state])).toEqual([[pendingRowId('.eth'), 0, 'on'], [pendingPacketRowId(ORIGIN), 1, 'off']])
    expect(list.rows[0]?.pending).toEqual({ kind: 'engine', first: true, canPlace: true })
  })

  it('make one group for the namespace of several resolvers, each with a row, and a group for each namespace', () => {
    const list = setup([packet('.eth'), packet('.eth', { origin: 'https://other.example' }), packet('.og')]).commands.withGroups(LIST)
    expect(list.groups.map((each) => each.key)).toEqual(['.com', '.eth', '.og', '*'])
    expect(list.rows.filter((row) => row.key === '.eth')).toHaveLength(3)
  })

  it('make no group for a namespace the registry holds, nor for every other name', () => {
    const list = setup([packet('.com'), packet('*')]).commands.withGroups(LIST)
    expect(list.groups).toEqual(LIST.groups)
    expect(list.rows.filter((row) => row.key === '*')).toEqual([])
  })

  it('join a group the registry holds for another resolver: the resolver not added follows its rows with Try again, and its engine row reads off, since the router closes it', () => {
    const rows: PageList['rows'] = [
      { id: 'https://site.example#names', key: '.eth', type: 'name-resolution', name: 'Names', builtIn: false, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: false },
      { id: 'builtin:chromium-eth', key: '.eth', type: 'name-resolution', name: 'Orivon', builtIn: true, engine: true, state: 'on', order: 1, isDefault: false, health: { status: 'working' }, privateWindows: true }
    ]
    const held: PageList = { ...LIST, groups: [group('.eth'), group('*')], rows }
    const list = setup([packet('.eth', { state: 'given-up', reason: 'a reason' })]).commands.withGroups(held)
    expect(list.groups).toEqual(held.groups)
    expect(list.rows.map(({ id, order, state, pending }) => [id, order, state, pending?.kind])).toEqual([
      ['https://site.example#names', 0, 'on', undefined],
      ['builtin:chromium-eth', 1, 'off', 'engine'],
      [pendingPacketRowId(ORIGIN), 2, 'off', 'resolver']
    ])
    expect(list.rows[1]).toMatchObject({ engine: true, health: { status: 'off' }, pending: { kind: 'engine', first: false, canPlace: false, held: true } })
    expect(list.rows[2]?.pending).toEqual({ kind: 'resolver', state: 'given-up', reason: 'a reason', canTryAgain: true })
    // Placed first once, the engine row of that group is as the registry has it.
    const placed = setup([packet('.eth', { engineFirst: true })]).commands.withGroups(held)
    expect(placed.rows.find((row) => row.id === 'builtin:chromium-eth')).toEqual(rows[1])
  })

  it('make none while the install has published nothing', () => {
    expect(pendingCommands({ privateSession: false }, () => undefined).withGroups(LIST)).toEqual(LIST)
  })

  it('show the rows in a private window with nothing to try and nothing to place', () => {
    const list = setup([packet('.eth', { state: 'private', reason: 'a private window adds nothing' })], true).commands.withGroups(LIST)
    expect(list.rows.map((row) => row.pending)).toEqual([
      { kind: 'resolver', state: 'private', reason: 'a private window adds nothing', canTryAgain: false },
      { kind: 'engine', first: false, canPlace: false }
    ])
  })
})

describe('placing the engine row among a namespace\'s rows', () => {
  const move = (id: string, toIndex: number, packets: readonly PendingPacket[] = [packet('.eth')], privateSession = false) => {
    const made = setup(packets, privateSession)
    return made.commands.move({ id, key: '.eth', toIndex }).then((reply) => ({ reply, place: made.place }))
  }

  it('opens the namespace when the engine row is moved to the top, and takes it back when it is moved below the resolver', async () => {
    const up = await move(pendingRowId('.eth'), 0)
    expect(up.reply).toEqual({ ok: true })
    expect(up.place).toHaveBeenCalledWith('.eth', true)
    const down = await move(pendingRowId('.eth'), 1, [packet('.eth', { engineFirst: true })])
    expect(down.place).toHaveBeenCalledWith('.eth', false)
  })

  it('reads the move of the resolver\'s row by where it leaves the engine row: to the bottom puts the engine row first', async () => {
    expect((await move(pendingPacketRowId(ORIGIN), 1)).place).toHaveBeenCalledWith('.eth', true)
    expect((await move(pendingPacketRowId(ORIGIN), 0, [packet('.eth', { engineFirst: true })])).place).toHaveBeenCalledWith('.eth', false)
  })

  it('leaves a resolver not added above the engine row unless the engine row is first of all, so a second resolver closes the namespace too', async () => {
    const two = [packet('.eth'), packet('.eth', { origin: 'https://other.example' })]
    expect((await move(pendingRowId('.eth'), 1, two)).place).toHaveBeenCalledWith('.eth', false)
    expect((await move(pendingRowId('.eth'), 0, two)).place).toHaveBeenCalledWith('.eth', true)
  })

  it('answers nothing for a row of the registry, so the registry moves it', async () => {
    const made = setup([packet('.eth')])
    expect(await made.commands.move({ id: 'https://site.example#names', key: '.eth', toIndex: 0 })).toBeUndefined()
    expect(await made.commands.move({ id: pendingRowId('.sol'), key: '.sol', toIndex: 0 })).toBeUndefined()
    expect(made.place).not.toHaveBeenCalled()
  })

  it('refuses a place that is no number, and places nothing in a private window', async () => {
    const made = setup([packet('.eth')])
    expect(await made.commands.move({ id: pendingRowId('.eth'), key: '.eth', toIndex: -1 })).toEqual({ ok: false, reason: 'invalid-request' })
    const refused = await move(pendingRowId('.eth'), 0, [packet('.eth', { state: 'private' })], true)
    expect(refused.reply).toEqual({ ok: false, reason: 'private-session' })
    expect(refused.place).not.toHaveBeenCalled()
  })

  it('places nothing for a resolver not added in a group the registry holds: that group is ordered by the registry', async () => {
    const made = setup([packet('.eth')])
    expect(await made.commands.move({ id: pendingPacketRowId(ORIGIN), key: '.eth', toIndex: 0 }, new Set(['.eth']))).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(made.place).not.toHaveBeenCalled()
  })

  it('says it failed when the place could not be recorded', async () => {
    const made = setup([packet('.eth')])
    made.place.mockResolvedValueOnce(false)
    expect(await made.commands.move({ id: pendingRowId('.eth'), key: '.eth', toIndex: 0 })).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('Try again on a resolver not added', () => {
  const ask = async (commands: ReturnType<typeof setup>['commands'], origin: unknown = ORIGIN) => await commands.handle({ type: 'tryResolverAgain', origin })

  it('runs the try for a resolver that was refused or given up, and says it ended', async () => {
    for (const state of ['refused', 'given-up'] as const) {
      const made = setup([packet('.eth', { state })])
      expect(await ask(made.commands), state).toEqual({ ok: true })
      expect(made.source.tryAgain).toHaveBeenCalledWith(ORIGIN)
    }
  })

  it('is no try for a resolver being added now, an origin that is none, or a request that is no text', async () => {
    const made = setup([packet('.eth', { state: 'installing' })])
    expect(await ask(made.commands)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask(setup([packet('.eth')]).commands, 'https://other.example')).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(await ask(made.commands, 7)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(made.source.tryAgain).not.toHaveBeenCalled()
  })

  it('runs no try in a private window, which adds nothing', async () => {
    const made = setup([packet('.eth', { state: 'private' })], true)
    expect(await ask(made.commands)).toEqual({ ok: false, reason: 'private-session' })
    expect(made.source.tryAgain).not.toHaveBeenCalled()
  })

  it('says it failed while a try at the same resolver is under way, and that it is unknown when the install no longer holds it', async () => {
    expect(await ask(setup([packet('.eth')], false, async () => 'busy').commands)).toEqual({ ok: false, reason: 'failed' })
    expect(await ask(setup([packet('.eth')], false, async () => 'unknown').commands)).toEqual({ ok: false, reason: 'unknown-entry' })
  })

  it('answers no other request, and says unavailable before the install published its rows', async () => {
    expect(await setup([]).commands.handle({ type: 'setState' })).toBeUndefined()
    expect(await pendingCommands({ privateSession: false }, () => undefined).handle({ type: 'tryResolverAgain', origin: ORIGIN })).toEqual({ ok: false, reason: 'unavailable' })
  })
})
