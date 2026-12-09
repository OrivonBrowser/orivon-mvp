// The Swarm package as the registry's names hold it once the build has added it: the record the first start keeps for it, from what its manifest says. For the specs that read its card.
import { expect } from 'vitest'
import type { PackageInfo } from '../../../contracts/index.js'
import { SWARM_APP_ID, swarmManifest } from '../../../packages/swarm/integration/declaration.js'
import { SWARM_PACKET } from '../../../packages/swarm/listing.js'
import { originOf } from '../install-entry-points.js'
import { createPackageNames } from '../package-names.js'
import type { PackageNames } from '../package-names.js'

export const SWARM_PACKET_ORIGIN = originOf(SWARM_PACKET)

/** What the packet's manifest says of the package: its name and its `package` block, as the first start keeps them in the record. */
export const SWARM_MANIFEST = JSON.parse(swarmManifest([])) as { readonly name: string, readonly package: PackageInfo }

/** The package names of a build that pairs `orivon.swarm` with the packet's origin, holding the record the first start keeps for it. */
export function swarmPackageNames (): PackageNames {
  const names = createPackageNames({ userData: undefined, paired: (name, origin) => name === SWARM_APP_ID && origin === SWARM_PACKET_ORIGIN })
  expect(names.keep({ origin: SWARM_PACKET_ORIGIN, name: SWARM_APP_ID, title: SWARM_MANIFEST.name, info: SWARM_MANIFEST.package }, () => true)).toBeDefined()
  return names
}
