// Every integration the browser ships that runs a bundle of its own, listed once: the host of each is started from its spec, and what each may use is recorded from its
// declaration, both by reading this list and nothing else. A package that ships an integration appends its door's entries here, one line each.
import { NODES_SHIPPED } from '../../../packages/nodes/main/index.js'
import { THORCHAIN_SHIPPED } from '../../../packages/thorchain/main/index.js'
import { WEB3_SHIPPED } from '../../../packages/web3/main/index.js'
import type { ShippedIntegration } from '../../shipped-bundle/shipped.js'

export const SHIPPED_INTEGRATIONS: readonly ShippedIntegration[] = [WEB3_SHIPPED, ...NODES_SHIPPED, ...THORCHAIN_SHIPPED]
