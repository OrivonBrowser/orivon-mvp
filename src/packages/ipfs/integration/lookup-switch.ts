// The reader's page learning whether the person's lookup-service switch is on, the one choice that lets the node's row ask a name service for an IPNS record. The switch is the
// package's setting, kept in the browser's main process, and the page has no door to it but the offer its host is lent (`../../../integrations/host-offer-wire.ts`): the values the host's
// own session answers at `OFFER_VALUES` carry the choice as it stands at that ask, as the node's page last reported it. A page asks again at each mount, so a switch the person turns off is off for the next load, and it
// reads anything but a plain "on" as off: no offer (a copy of this reader that no package lent one), an answer that is not ready or failed, a request that fails, a text that is not the
// package's word. A key is never sent to a third party on a guess.
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import { LOOKUP_ON, LOOKUP_SERVICE_VALUE } from '../lookup-service-offer.js'

/** How the page asks its own host: the page's `fetch` over a path of its own origin. */
export type OfferFetch = (path: string) => Promise<Pick<Response, 'status' | 'json'>>

/** Whether the switch is on, as the offer says it now. Never rejects. */
export async function lookupServiceOn (ask: OfferFetch): Promise<boolean> {
  try {
    const answer = await ask(OFFER_VALUES)
    if (answer.status !== 200) return false
    const { values } = (await answer.json() ?? {}) as { values?: unknown }
    return typeof values === 'object' && values !== null && (values as Record<string, unknown>)[LOOKUP_SERVICE_VALUE] === LOOKUP_ON
  } catch {
    return false
  }
}

export interface LookupSwitch {
  /** What the switch read at the last `refresh`: off until one has. */
  readonly allowed: () => boolean
  /** Asks the offer again, and resolves once `allowed` says what it answered. */
  readonly refresh: () => Promise<void>
}

export function lookupSwitch (ask: OfferFetch): LookupSwitch {
  let on = false
  return {
    allowed: () => on,
    refresh: async () => { on = await lookupServiceOn(ask) }
  }
}
