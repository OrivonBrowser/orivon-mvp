import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { aboveEngine, engineRowOf, settleEngineFirst } from '../engine-order.js'
import { add, backToBuiltIn, move, remove, removeIntegration, setState } from '../registry-edit.js'
import { ENGINE_NAME, engineRowId, entriesOf, isEngineRow } from '../registry-model.js'
import type { IntegrationEntry } from '../registry-model.js'
import { accepted, builtIn, installed, installedId, seeded } from './fixtures.js'

const nameResolver = (id: string, namespace: string): Integration => ({ type: 'name-resolution', id, name: id.toUpperCase(), namespaces: [namespace] })

/** The rows of a name-resolution key as 'name:state', in order. */
const rowsOf = (entries: readonly IntegrationEntry[], key: string): string[] =>
  entriesOf(entries, 'name-resolution', key).map((entry) => `${entry.name}:${entry.state}`)

const ref = (id: string, key: string): { id: string, key: string } => ({ id, key })

describe('the engine row', () => {
  it('is the built-in row of the browser\'s own engine, told apart by its own field and named by key', () => {
    expect(engineRowId('.eth')).toBe('builtin:chromium-eth')
    expect(engineRowId('.COM')).toBe('builtin:chromium-com')
    expect(engineRowId('*')).toBe('builtin:chromium')
    const [row] = seeded(engineRowOf('.eth'))
    expect(row).toMatchObject({ id: 'builtin:chromium-eth', type: 'name-resolution', key: '.eth', name: ENGINE_NAME, builtIn: true, engine: true, state: 'on' })
    expect(row?.origin).toBeUndefined()
    expect(isEngineRow(row as IntegrationEntry)).toBe(true)
  })

  it('is added to a group by the first installed name resolver of its key, and by no other add', () => {
    const entries = seeded(installed(nameResolver('a', '.orv'), '.orv'))
    expect(entriesOf(entries, 'name-resolution', '.orv').filter(isEngineRow).map((row) => row.id)).toEqual(['builtin:chromium-orv'])
    const second = accepted(add(entries, installed(nameResolver('b', '.orv'), '.orv')))
    expect(entriesOf(second, 'name-resolution', '.orv').filter(isEngineRow)).toHaveLength(1)
    expect(seeded(builtIn('ens', 'name-resolution', '.eth')).some(isEngineRow)).toBe(false)
  })

  it('cannot be removed, row by row or as an integration', () => {
    const entries = seeded(installed(nameResolver('a', '.orv'), '.orv'))
    expect(remove(entries, ref('builtin:chromium-orv', '.orv'))).toEqual({ ok: false, reason: 'built-in' })
    expect(removeIntegration(entries, 'builtin:chromium-orv')).toEqual({ ok: false, reason: 'built-in' })
  })

  it('goes with the last installed row of its key, except in the group of every other name', () => {
    const orv = seeded(installed(nameResolver('a', '.orv'), '.orv'))
    expect(accepted(remove(orv, ref(installedId('a'), '.orv')))).toEqual([])
    const other = seeded(installed(nameResolver('a', '*'), '*'))
    expect(rowsOf(accepted(remove(other, ref(installedId('a'), '*'))), '*')).toEqual(['Orivon:on'])
  })

  it('can be switched off or on, never to ask', () => {
    const entries = seeded(installed(nameResolver('a', '.com'), '.com'))
    const off = accepted(setState(entries, ref('builtin:chromium-com', '.com'), 'off'))
    expect(rowsOf(off, '.com')).toEqual(['Orivon:off', 'A:on'])
    expect(rowsOf(accepted(setState(off, ref('builtin:chromium-com', '.com'), 'on')), '.com')).toEqual(['Orivon:on', 'A:on'])
    expect(setState(entries, ref('builtin:chromium-com', '.com'), 'ask')).toEqual({ ok: false, reason: 'wrong-state' })
  })

  it('stays on in the group of every other name while no integration row above it is on', () => {
    const entries = seeded(engineRowOf('*'))
    const engine = ref('builtin:chromium', '*')
    expect(setState(entries, engine, 'off')).toEqual({ ok: false, reason: 'engine-needed' })

    const withRow = seeded(engineRowOf('*'), installed(nameResolver('a', '*'), '*'))
    expect(setState(withRow, engine, 'off')).toEqual({ ok: false, reason: 'engine-needed' })

    const above = accepted(move(withRow, ref(installedId('a'), '*'), 0, { confirmed: true }))
    const off = accepted(setState(above, engine, 'off'))
    expect(rowsOf(off, '*')).toEqual(['A:on', 'Orivon:off'])
    expect(setState(off, ref(installedId('a'), '*'), 'off')).toEqual({ ok: false, reason: 'engine-needed' })
    expect(setState(off, ref(installedId('a'), '*'), 'ask').ok).toBe(true)
    expect(rowsOf(accepted(remove(off, ref(installedId('a'), '*'))), '*')).toEqual(['Orivon:on'])
  })

  it('does not keep a row above it on when Orivon turns that row off to keep a rule, which the person\'s own press is refused for', () => {
    const above = accepted(move(seeded(engineRowOf('*'), installed(nameResolver('a', '*'), '*')), ref(installedId('a'), '*'), 0, { confirmed: true }))
    const off = accepted(setState(above, ref('builtin:chromium', '*'), 'off'))
    expect(setState(off, ref(installedId('a'), '*'), 'off', {})).toEqual({ ok: false, reason: 'engine-needed' })
    expect(rowsOf(accepted(setState(off, ref(installedId('a'), '*'), 'off', { enforced: true })), '*')).toEqual(['A:off', 'Orivon:off'])
  })

  it('may be switched off in another group, which keeps those names off DNS', () => {
    const entries = seeded(installed(nameResolver('a', '.orv'), '.orv'))
    expect(rowsOf(accepted(setState(entries, ref('builtin:chromium-orv', '.orv'), 'off')), '.orv')).toEqual(['A:on', 'Orivon:off'])
  })

  it('keeps its place when the built-ins of its group are put back', () => {
    const entries = seeded(builtIn('ens', 'name-resolution', '.eth'), engineRowOf('.eth'), installed(nameResolver('a', '.eth'), '.eth'))
    const arranged = accepted(setState(entries, ref('builtin:ens', '.eth'), 'off'))
    expect(rowsOf(arranged, '.eth')).toEqual(['ENS:off', 'A:on', 'Orivon:on'])
    expect(rowsOf(accepted(backToBuiltIn(arranged, 'name-resolution', '.eth')), '.eth')).toEqual(['ENS:on', 'A:on', 'Orivon:on'])
  })
})

describe('placement at install', () => {
  it('puts a row for a name the internet does not use above the engine row, under the rows already above it', () => {
    for (const namespace of ['.orv', '.ox']) {
      const first = seeded(installed(nameResolver('a', namespace), namespace))
      expect(rowsOf(first, namespace)).toEqual(['A:on', 'Orivon:on'])
      const second = accepted(add(first, installed(nameResolver('b', namespace), namespace)))
      expect(rowsOf(second, namespace)).toEqual(['A:on', 'B:on', 'Orivon:on'])
      expect(entriesOf(second, 'name-resolution', namespace).map((row) => row.enginePlaced)).toEqual([undefined, undefined, undefined])
    }
  })

  it('puts a row for a delegated top-level domain, or for every other name, below the engine row', () => {
    for (const namespace of ['.com', '*']) {
      const first = seeded(installed(nameResolver('a', namespace), namespace))
      expect(rowsOf(first, namespace)).toEqual(['Orivon:on', 'A:on'])
      const second = accepted(add(first, installed(nameResolver('b', namespace), namespace)))
      expect(rowsOf(second, namespace)).toEqual(['Orivon:on', 'A:on', 'B:on'])
      expect(aboveEngine(entriesOf(second, 'name-resolution', namespace))).toEqual([])
    }
  })

  it('puts a built-in resolver described after the engine row above it, as an installed one', () => {
    const entries = seeded(builtIn('ens', 'name-resolution', '.eth'), engineRowOf('.eth'), builtIn('other', 'name-resolution', '.eth'))
    expect(rowsOf(entries, '.eth')).toEqual(['ENS:on', 'OTHER:on', 'Orivon:on'])
  })

  it('lands under the built-in resolver of its group, which it never displaces', () => {
    const entries = seeded(builtIn('ens', 'name-resolution', '.eth'), engineRowOf('.eth'), installed(nameResolver('a', '.eth'), '.eth'))
    expect(rowsOf(entries, '.eth')).toEqual(['ENS:on', 'A:on', 'Orivon:on'])
  })
})

describe('a move above the engine row', () => {
  const start = seeded(installed(nameResolver('a', '.com'), '.com'), installed(nameResolver('b', '.com'), '.com'))
  const a = ref(installedId('a'), '.com')
  const b = ref(installedId('b'), '.com')

  it('is refused in a group the internet answers until the person confirmed it', () => {
    expect(move(start, a, 0)).toEqual({ ok: false, reason: 'needs-confirmation' })
    expect(move(start, a, 0, { confirmed: false })).toEqual({ ok: false, reason: 'needs-confirmation' })
    expect(rowsOf(start, '.com')).toEqual(['Orivon:on', 'A:on', 'B:on'])
  })

  it('is allowed with the confirmation, and records that the person placed the row', () => {
    const above = accepted(move(start, a, 0, { confirmed: true }))
    expect(rowsOf(above, '.com')).toEqual(['A:on', 'Orivon:on', 'B:on'])
    expect(entriesOf(above, 'name-resolution', '.com').map((row) => row.enginePlaced)).toEqual([true, undefined, undefined])
    expect(entriesOf(above, 'name-resolution', '.com').map((row) => row.order)).toEqual([0, 1, 2])
  })

  it('asks again for each row that newly stands above, and never for a move among the rows above or below', () => {
    const one = accepted(move(start, a, 0, { confirmed: true }))
    expect(move(one, b, 0)).toEqual({ ok: false, reason: 'needs-confirmation' })
    const two = accepted(move(one, b, 0, { confirmed: true }))
    expect(rowsOf(two, '.com')).toEqual(['B:on', 'A:on', 'Orivon:on'])
    expect(rowsOf(accepted(move(two, a, 0)), '.com')).toEqual(['A:on', 'B:on', 'Orivon:on'])
    expect(rowsOf(accepted(move(two, a, 2)), '.com')).toEqual(['B:on', 'Orivon:on', 'A:on'])
  })

  it('moving the engine row itself below an integration is a move above the engine as well', () => {
    expect(move(start, ref('builtin:chromium-com', '.com'), 2)).toEqual({ ok: false, reason: 'needs-confirmation' })
    expect(rowsOf(accepted(move(start, ref('builtin:chromium-com', '.com'), 2, { confirmed: true })), '.com')).toEqual(['A:on', 'B:on', 'Orivon:on'])
  })

  it('needs no confirmation where the internet does not answer the name', () => {
    const orv = seeded(installed(nameResolver('a', '.orv'), '.orv'), installed(nameResolver('b', '.orv'), '.orv'))
    expect(rowsOf(accepted(move(orv, ref(installedId('b'), '.orv'), 0)), '.orv')).toEqual(['B:on', 'A:on', 'Orivon:on'])
    expect(rowsOf(accepted(move(orv, ref('builtin:chromium-orv', '.orv'), 0)), '.orv')).toEqual(['Orivon:on', 'A:on', 'B:on'])
  })

  it('is refused in every other name when it would leave the engine row off with nothing above it', () => {
    const other = seeded(installed(nameResolver('a', '*'), '*'))
    const off = accepted(setState(accepted(move(other, ref(installedId('a'), '*'), 0, { confirmed: true })), ref('builtin:chromium', '*'), 'off'))
    expect(move(off, ref(installedId('a'), '*'), 1)).toEqual({ ok: false, reason: 'engine-needed' })
  })
})

describe('nothing pins the built-in name resolver', () => {
  const entries = seeded(builtIn('ens', 'name-resolution', '.eth'), engineRowOf('.eth'), installed(nameResolver('a', '.eth'), '.eth'), installed(nameResolver('b', '.eth'), '.eth'))

  it('lets an installed row take the top of .eth', () => {
    expect(rowsOf(entries, '.eth')).toEqual(['ENS:on', 'A:on', 'B:on', 'Orivon:on'])
    expect(rowsOf(accepted(move(entries, ref(installedId('b'), '.eth'), 0)), '.eth')).toEqual(['B:on', 'ENS:on', 'A:on', 'Orivon:on'])
  })

  it('lets the built-in row move like any other', () => {
    expect(rowsOf(accepted(move(entries, ref('builtin:ens', '.eth'), 2)), '.eth')).toEqual(['A:on', 'B:on', 'ENS:on', 'Orivon:on'])
    expect(rowsOf(accepted(move(entries, ref('builtin:ens', '.eth'), 99)), '.eth')).toEqual(['A:on', 'B:on', 'Orivon:on', 'ENS:on'])
  })
})

describe('settleEngineFirst', () => {
  const placedAbove = (): readonly IntegrationEntry[] => {
    const entries = seeded(installed(nameResolver('a', '.com'), '.com'), installed(nameResolver('b', '.com'), '.com'))
    const above = accepted(move(entries, ref(installedId('a'), '.com'), 0, { confirmed: true }))
    return above.map(({ enginePlaced: _, ...row }) => row)
  }

  it('moves a row that stands above the engine in a name the internet answers below it, once, and records it', () => {
    const settled = settleEngineFirst(placedAbove())
    expect(rowsOf(settled, '.com')).toEqual(['Orivon:on', 'A:on', 'B:on'])
    expect(entriesOf(settled, 'name-resolution', '.com').map((row) => row.enginePlaced)).toEqual([undefined, true, undefined])
    expect(entriesOf(settled, 'name-resolution', '.com').map((row) => row.order)).toEqual([0, 1, 2])
  })

  it('leaves the row where the person puts it after that', () => {
    const settled = settleEngineFirst(placedAbove())
    const back = accepted(move(settled, ref(installedId('a'), '.com'), 0, { confirmed: true }))
    expect(rowsOf(settleEngineFirst(back), '.com')).toEqual(['A:on', 'Orivon:on', 'B:on'])
  })

  it('is idempotent, and touches nothing in a name the internet does not answer', () => {
    const settled = settleEngineFirst(placedAbove())
    expect(settleEngineFirst(settled)).toEqual(settled)
    const orv = seeded(installed(nameResolver('a', '.orv'), '.orv'))
    expect(settleEngineFirst(orv)).toEqual(orv)
    expect(settleEngineFirst([])).toEqual([])
  })

  it('moves a row of every other name that stands above the engine without the person\'s mark', () => {
    const entries = seeded(installed(nameResolver('a', '*'), '*'))
    const above = entriesOf(accepted(move(entries, ref(installedId('a'), '*'), 0, { confirmed: true })), 'name-resolution', '*').map(({ enginePlaced: _, ...row }) => row)
    expect(rowsOf(above, '*')).toEqual(['A:on', 'Orivon:on'])
    expect(rowsOf(settleEngineFirst(above), '*')).toEqual(['Orivon:on', 'A:on'])
  })
})
