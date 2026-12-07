import { describe, expect, it } from 'vitest'
import { ipfsManifest } from '../../../packages/ipfs/manifest.js'
import { SWARM_APP_ID, swarmManifest } from '../../../packages/swarm/integration/declaration.js'
import { IPFS_APP_ID } from '../../../packages/ipfs/node/declaration.js'
import { BUILTIN_PACKAGES } from '../builtins/packages.js'

// A card of a name the table and an installed packet both hold is the packet's (`packages.ts` `joinedCard`), so its title is the name the packet's manifest gives the package: a line of
// the table that titles it differently is a title no card ever shows, and the specs that name the card by its title read the packet's.
describe('the table\'s title of a package a packet holds', () => {
  it.each([
    [IPFS_APP_ID, ipfsManifest([])],
    [SWARM_APP_ID, swarmManifest([])]
  ])('is the name %s\'s packet gives it in its manifest', (name, manifest) => {
    expect(BUILTIN_PACKAGES.find((each) => each.name === name)?.title).toBe((JSON.parse(manifest) as { name: string }).name)
  })
})
