// What a spec of a copied web link stands up: the schemes the IPFS and Swarm packages claim, and the link hosts the IPFS package declares for its own, as the registry feeds them
// while the package is the integration in use for its schemes.
import { LINK_GATEWAYS } from '../../../packages/ipfs/integration/declaration.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'
import { LINK_GATEWAY_TABLE } from '../../name-gateways/link-gateway-table.js'

/** Claims the two packages' schemes and puts the IPFS package's link hosts in force. `releaseIpfsLinks` ends both. */
export function claimIpfsWithLinks (): void {
  claimIpfsAndSwarm()
  LINK_GATEWAY_TABLE.set(LINK_GATEWAYS)
}

export function releaseIpfsLinks (): void {
  releaseSchemes()
  LINK_GATEWAY_TABLE.set([])
}
