// What the built-in web3:// integration holds: what an installed protocol would hold had the person accepted every row of the install question as it is first drawn, recorded
// at each start by the grant seed every shipped integration shares (`../../../main/shipped-bundle/grants.ts`), over this integration's declaration.
import { acceptedAll as acceptedAllOf, seedShippedGrant } from '../../../main/shipped-bundle/grants.js'
import type { ShippedGrantDeps } from '../../../main/shipped-bundle/grants.js'
import type { StandardsRead } from '../../../main/integrations/planned-uses.js'
import { WEB3_SHIPPED } from './host-spec.js'

export type Web3GrantDeps = ShippedGrantDeps

/** What the person would have agreed to: the grant of the type and every group of every code the browser describes, and no row the install question draws as off until it is turned on. */
export const acceptedAll = (standards: StandardsRead): ReturnType<typeof acceptedAllOf> => acceptedAllOf(WEB3_SHIPPED, standards)

/** Brings what the browser's web3:// integration holds up to what its declaration asks for (`seedShippedGrant`). */
export const seedWeb3Grant = (deps: Web3GrantDeps): ReturnType<typeof seedShippedGrant> => seedShippedGrant(WEB3_SHIPPED, deps)
