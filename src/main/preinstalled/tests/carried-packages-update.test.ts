// A package the build carries reaches a profile that holds an earlier copy only through the update every site takes, so each one must be able to take it with every other package of the build installed beside
// it: what an update finds installed from the site is what the site declares and nothing more, and no declaration needs itself to start.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { keysOf } from '../../../integrations/registry-model.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import { cycleRefusal, registryIdOf } from '../../integrations/cycle-check.js'
import { originOf } from '../../integrations/install-entry-points.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { installedOf } from '../../integrations/update-plan.js'
import type { PacketContent } from '../../shipped-bundle/packet.js'

interface Package { readonly name: string, readonly origin: string, readonly declarations: readonly Integration[] }

const packages: readonly Package[] = await Promise.all(PREINSTALLED_PACKETS.map(async (listing) => {
  const { packet } = await import(`../../../packages/${listing.name}/packet.ts`) as { readonly packet: PacketContent }
  const { integrations = [] } = JSON.parse(packet.manifest([])) as { readonly integrations?: readonly Integration[] }
  return { name: listing.name, origin: originOf(listing), declarations: integrations.filter(({ id }) => listing.ids.includes(id)) }
}))

/** Every row the packages of the build bring: one for each key a declaration serves, and those it brings under an id of its own. */
const rows = seeded(...packages.flatMap(({ origin, declarations }) => declarations.flatMap((declaration) => [
  ...keysOf(declaration).map((key) => installed(declaration, key, origin)),
  ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, origin, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
])))

describe('an update of a package the build carries', () => {
  it('reads packages that bring rows under ids of their own, and one that answers what the resolver of its own name needs', () => {
    expect(rows.some((row) => row.id.includes('@'))).toBe(true)
    const without = (origin: string) => rows.filter((row) => row.origin !== origin)
    expect(packages.some(({ origin, declarations }) => declarations.some((declaration) => cycleRefusal(declaration, origin, without(origin), declarations) !== null))).toBe(true)
  })

  it.each(packages)('finds installed from $name what it declares and nothing more, and refuses none of it as needed to start itself', ({ origin, declarations }) => {
    const held = installedOf(rows, origin)
    const withRows = declarations.filter((declaration) => keysOf(declaration).length > 0)
    expect(held.map(({ id }) => id).sort()).toEqual(withRows.map((declaration) => registryIdOf(origin, declaration)).sort())
    expect(declarations.flatMap((declaration) => cycleRefusal(declaration, origin, rows, declarations) ?? [])).toEqual([])
  })
})
