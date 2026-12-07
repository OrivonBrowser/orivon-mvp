// Tells the package's reader whether the person's lookup-service switch is on. The setting is held here, in the main process, and the reader's hidden page has no door to main but the
// offer its host is lent (`../../../../main/integration-host/host-offer.ts`), so the package lends that host an offer with no file and one text: the switch as it stands. The host answers the
// offer's list at each ask of the page's own fetch and reads the offer's `offered` at each answer, so `offered` is a getter and the page, which asks at each mount, reads the switch as the
// person left it a moment ago; a unit holds the host's answer to that. The page never says it is done, so the offer is never taken away. Nothing here is sealed: the text is a switch. No
// Electron, so the rules run under plain vitest.
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { lendHostOffer } from '../../../../main/integration-host/host-offer-hook.js'
import type { HostOffer, OfferMaker } from '../../../../main/integration-host/host-offer.js'
import type { Offered } from '../../../../integrations/host-offer-wire.js'
import { IPFS_DECLARATION_ID } from '../../integration/declaration.js'
import { LOOKUP_OFF, LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../../lookup-service-offer.js'

/** The settings this reads: only whether the node may ask a lookup service. */
export interface LookupSwitchSource {
  readonly lookupService: () => boolean
}

/** The offer of a reader's host that starts now: no file, and the switch as it reads at each answer. */
export function lookupServiceOffer (settings: LookupSwitchSource): OfferMaker {
  return async (): Promise<HostOffer> => ({
    get offered (): Offered {
      return { files: [], values: { [LOOKUP_SERVICE_VALUE]: settings.lookupService() ? LOOKUP_ON : LOOKUP_OFF } }
    },
    read: async () => undefined,
    imported: async () => {}
  })
}

/** Lends the reader of the package installed under `origin` the switch. A principal that cannot be made lends nothing, and the reader then reads the switch as off. */
export function lendLookupService (origin: string, settings: LookupSwitchSource): void {
  const principal = integrationPrincipal(origin, IPFS_DECLARATION_ID)
  if (principal !== null) lendHostOffer(principal, lookupServiceOffer(settings))
}
