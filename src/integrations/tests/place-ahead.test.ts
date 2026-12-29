import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { placeAhead } from '../place-ahead.js'
import { makeDefault, move, setState } from '../registry-edit.js'
import { entriesOf } from '../registry-model.js'
import type { IntegrationEntry } from '../registry-model.js'
import { ORIGIN, accepted, installed, installedId, seeded } from './fixtures.js'

const OTHER = 'https://other.example'
const engine = (id: string): Integration => ({ type: 'search', id, name: id, url: `https://${id}.example/?q=%s`, mode: 'web3' }) as Integration
const row = (id: string, origin = ORIGIN) => installed(engine(id), 'search', { origin })
const order = (entries: readonly IntegrationEntry[]): string[] => entriesOf(entries, 'search', 'search').map((entry) => entry.declaration?.id ?? '')

describe('placeAhead', () => {
  it('puts a row that landed last directly ahead of the named one, and moves no other', () => {
    const entries = seeded(row('first'), row('named'), row('after'), row('new'))
    expect(order(accepted(placeAhead(entries, ORIGIN, 'new', 'named')))).toEqual(['first', 'new', 'named', 'after'])
  })

  it('leaves a row the person put ahead of the named one ahead of both', () => {
    const start = seeded(row('named'), row('theirs', OTHER), row('new'))
    const moved = accepted(move(start, { id: installedId('theirs', OTHER), key: 'search' }, 0))
    expect(order(accepted(placeAhead(moved, ORIGIN, 'new', 'named')))).toEqual(['theirs', 'new', 'named'])
  })

  it('keeps the default the person made', () => {
    const start = accepted(makeDefault(seeded(row('named'), row('new')), { id: installedId('named'), key: 'search' }))
    const placed = accepted(placeAhead(start, ORIGIN, 'new', 'named'))
    expect(placed.find((entry) => entry.isDefault === true)?.id).toBe(installedId('named'))
  })

  it('passes nothing for a named row the person turned off: the row they use instead stays ahead', () => {
    const start = accepted(setState(seeded(row('named'), row('theirs', OTHER), row('new')), { id: installedId('named'), key: 'search' }, 'off'))
    expect(accepted(placeAhead(start, ORIGIN, 'new', 'named'))).toBe(start)
  })

  it('changes nothing when the row already stands ahead, or either is not there, or the named one is another site\'s', () => {
    const ahead = seeded(row('new'), row('middle'), row('named'))
    expect(accepted(placeAhead(ahead, ORIGIN, 'new', 'named'))).toBe(ahead)
    const alone = seeded(row('other'), row('new'))
    expect(accepted(placeAhead(alone, ORIGIN, 'new', 'named'))).toBe(alone)
    expect(accepted(placeAhead(alone, ORIGIN, 'named', 'new'))).toBe(alone)
    const foreign = seeded(row('named', OTHER), row('new'))
    expect(accepted(placeAhead(foreign, ORIGIN, 'new', 'named'))).toBe(foreign)
  })
})
