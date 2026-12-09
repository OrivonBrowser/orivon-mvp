// Tells the node's page the person's earlier choice of opening a port on the router. The choice is the browser's own setting, held in the main process, and a hidden page has no door to main
// but what its host is lent (`../../../../main/integration-host/host-offer.ts`): the node's host is lent one text as values it keeps current, which the node's page reads once, at its first
// start, and keeps in its own storage (`../../node/open-port-choice.ts`). Nothing here is sealed: the text is a switch. No Electron, so the rules run under plain vitest.
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { lendHostValues } from '../../../../main/integration-host/host-offer-hook.js'
import type { OfferValues } from '../../../../main/integration-host/host-offer.js'
import { IPFS_NODE_DECLARATION_ID } from '../../node/declaration.js'
import { ROUTER_PORT_OFF, ROUTER_PORT_ON, ROUTER_PORT_VALUE } from '../../router-port-offer.js'

/** The person's earlier choice of opening a port on the router, as the browser's setting holds it. */
export type EarlierOpenPort = () => boolean

/** The values of the node's host: the earlier choice as it reads at each ask, on when the browser holds none. */
export function earlierOpenPortValues (earlierOpenPort: EarlierOpenPort = () => true): OfferValues {
  return () => ({ [ROUTER_PORT_VALUE]: earlierOpenPort() ? ROUTER_PORT_ON : ROUTER_PORT_OFF })
}

/** Lends the node of the package installed under `origin` the earlier choice, and `beside` (values the main side keeps for the node besides it). A principal that cannot be made lends nothing: the node's page then reads no earlier choice and keeps its own default. */
export function lendEarlierOpenPort (origin: string, earlierOpenPort?: EarlierOpenPort, beside?: OfferValues): void {
  const node = integrationPrincipal(origin, IPFS_NODE_DECLARATION_ID)
  if (node === null) return
  const earlier = earlierOpenPortValues(earlierOpenPort)
  lendHostValues(node, beside === undefined ? earlier : () => ({ ...beside(), ...earlier() }))
}
