// Tells the package's pages whether the person's lookup-service switch is on. The setting is held here, in the main process, and a hidden page has no door to main but what its host is lent
// (`../../../../main/integration-host/host-offer.ts`). The reader's host is lent an offer with no file and one text: the switch as it stands. The host answers the offer's list at each ask
// of the page's own fetch and reads the offer's `offered` at each answer, so `offered` is a getter and the page, which asks at each mount, reads the switch as the person left it a moment ago; a
// unit holds the host's answer to that. The page never says it is done, so the offer is never taken away. The node's host is lent the same text as values it keeps current rather than an
// offer, because its offer is the one-time move of an earlier node, which ends with the page's word: the node's page asks for the values at each start of its component and while it runs,
// so a switch turned at any time is read. Nothing here is sealed: the text is a switch. No Electron, so the rules run under plain vitest.
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { lendHostOffer, lendHostValues } from '../../../../main/integration-host/host-offer-hook.js'
import type { HostOffer, OfferMaker, OfferValues } from '../../../../main/integration-host/host-offer.js'
import type { Offered } from '../../../../integrations/host-offer-wire.js'
import { IPFS_DECLARATION_ID } from '../../integration/declaration.js'
import { IPFS_NODE_DECLARATION_ID } from '../../node/declaration.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../../lookup-service-offer.js'
import { ROUTER_PORT_OFF, ROUTER_PORT_ON, ROUTER_PORT_VALUE } from '../../router-port-offer.js'

/** The settings this reads: only whether the node may ask a lookup service. */
export interface LookupSwitchSource {
  readonly lookupService: () => boolean
}

/** The switch as the text a page reads it as: the package's word for on or off. */
const switchText = (settings: LookupSwitchSource): Readonly<Record<string, string>> => ({ [LOOKUP_SERVICE_VALUE]: settings.lookupService() ? LOOKUP_ON : LOOKUP_OFF })

/** The person's earlier choice of opening a port on the router, as the browser's setting holds it; the node's page keeps it once, at its first start (`../../node/open-port-choice.ts`). */
export type EarlierOpenPort = () => boolean

/** The values of the node's host: the switch as it reads at each ask, for as long as the node's page runs, and the earlier choice of opening a port. */
export function lookupServiceValues (settings: LookupSwitchSource, earlierOpenPort: EarlierOpenPort = () => true): OfferValues {
  return () => ({ ...switchText(settings), [ROUTER_PORT_VALUE]: earlierOpenPort() ? ROUTER_PORT_ON : ROUTER_PORT_OFF })
}

/** The offer of a reader's host that starts now: no file, and the switch as it reads at each answer. */
export function lookupServiceOffer (settings: LookupSwitchSource): OfferMaker {
  return async (): Promise<HostOffer> => ({
    get offered (): Offered {
      return { files: [], values: switchText(settings) }
    },
    read: async () => undefined,
    imported: async () => {}
  })
}

/**
 * Lends the reader and the node of the package installed under `origin` the switch. A principal that cannot be made lends nothing: the reader then reads the switch as off, and the node starts on
 * the routing that asks the IPFS network alone.
 */
export function lendLookupService (origin: string, settings: LookupSwitchSource, earlierOpenPort?: EarlierOpenPort): void {
  const reader = integrationPrincipal(origin, IPFS_DECLARATION_ID)
  if (reader !== null) lendHostOffer(reader, lookupServiceOffer(settings))
  const node = integrationPrincipal(origin, IPFS_NODE_DECLARATION_ID)
  if (node !== null) lendHostValues(node, lookupServiceValues(settings, earlierOpenPort))
}
