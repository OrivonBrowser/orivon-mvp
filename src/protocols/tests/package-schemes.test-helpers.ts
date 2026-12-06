// The address schemes the IPFS and Swarm packages serve, as a spec of the address table or of a layer that reads it stands them: the table holds no descriptor for either scheme, so
// `ipfs://`, `ipns://` and `bzz://` are served while the claims main makes for the packages' integrations are in it (`claimSchemes`).
import { ipfsClaims } from '../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { swarmClaims } from '../../packages/swarm/reader/tests/host-world.test-helpers.js'
import { BUILTIN_ADDRESSES } from '../builtin.js'
import type { SchemeClaim } from '../scheme-claims.js'

/** The claims of `ipfs://`, `ipns://` (the IPFS package's) and `bzz://` (the Swarm package's), each following names. */
export function ipfsAndSwarmClaims (): SchemeClaim[] {
  return [...ipfsClaims(), ...swarmClaims(false)]
}

/** Hands the process's address table the claims of the two packages, with `others` besides: it replaces whatever the table held, so a spec that claims a scheme of its own passes it here. `releaseSchemes` ends it. */
export function claimIpfsAndSwarm (...others: readonly SchemeClaim[]): void {
  BUILTIN_ADDRESSES.claimSchemes([...ipfsAndSwarmClaims(), ...others])
}

/** Leaves the process's address table with no claim, as a run with no integration serving a scheme has it. */
export function releaseSchemes (): void {
  BUILTIN_ADDRESSES.claimSchemes([])
}
