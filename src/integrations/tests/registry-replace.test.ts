import { describe, expect, it } from 'vitest'
import { add, move, removeIntegration, setPrivateWindows, setState } from '../registry-edit.js'
import { placesOf, takePlaces } from '../registry-replace.js'
import { entriesOf } from '../registry-model.js'
import type { IntegrationEntry } from '../registry-model.js'
import { accepted, builtIn, installed, nodeDeclaration, seeded } from './fixtures.js'

const ETH = 'ETH_NET_0_1_READONLY'
const OLD = 'https://old.example'
const NEW = 'https://new.example'
const node = (origin: string) => installed(nodeDeclaration('mine', [ETH]), ETH, { origin })
const rowsOf = (entries: readonly IntegrationEntry[]): string[] => entriesOf(entries, 'network-node', ETH).map((row) => `${row.id}:${row.state}:${String(row.privateWindows ?? 'unset')}`)

/** The version held, moved first, as an update does it: the old rows go, the new ones are added, and take their places. */
const replaced = (held: readonly IntegrationEntry[]): readonly IntegrationEntry[] => {
  const places = placesOf(held, OLD)
  const gone = accepted(removeIntegration(held, `${OLD}#mine`))
  return takePlaces(accepted(add(gone, node(NEW))), places, OLD, NEW)
}

describe('the rows of a version that takes the place of another', () => {
  const start = seeded(builtIn('helios', 'network-node', ETH), node(OLD), builtIn('other', 'network-node', ETH))
  const ref = { id: `${OLD}#mine`, key: ETH }

  it('stay off, in their place and with their private window answer', () => {
    const chosen = accepted(setPrivateWindows(accepted(setState(accepted(move(start, ref, 0)), ref, 'off')), ref.id, true))
    expect(rowsOf(replaced(chosen))).toEqual([`${NEW}#mine:off:true`, 'builtin:helios:on:unset', 'builtin:other:on:unset'])
  })

  it('stay where they were between the others when left on', () => {
    expect(rowsOf(replaced(start))).toEqual(['builtin:helios:on:unset', `${NEW}#mine:on:unset`, 'builtin:other:on:unset'])
  })
})
