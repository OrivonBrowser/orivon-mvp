// The network nodes the browser ships as integrations of a package of their own, described by that package: the rows that join the list of every built-in row, and the entries that join the
// list of the integrations that run a bundle (`shipped.ts`). A package that ships a network node as a built-in row and not as a packet appends its door here.
import * as door from '../../../packages/thorchain/main/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import type { ShippedIntegration } from '../../shipped-bundle/shipped.js'

export const packagedNodesSource = (): readonly NewBuiltIn[] => door.thorchainRows()

export const PACKAGED_NODES_SHIPPED: readonly ShippedIntegration[] = door.THORCHAIN_SHIPPED
