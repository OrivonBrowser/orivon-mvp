// Whether the page may ask the router for a port: the person's earlier choice of opening one, carried once. A profile of an earlier version holds the switch as a setting of the browser; the
// browser's main side lends its value to the page (`../router-port-offer.ts`), and the page keeps it in its own storage at the first start that reads it, so from then on the page is the one
// that holds it and the setting is read no more. A value that cannot be read at the first start counts as off for that start and is not kept, so a choice the person made is never read as on
// by a failure. Beside it the page asks the router only under the `tcp.router` grant, which is the person's word for this package, and which they can take back on its page.
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import { ROUTER_PORT_OFF, ROUTER_PORT_ON, ROUTER_PORT_VALUE } from '../router-port-offer.js'
import type { ValuesFetch } from './routing-choice.js'

/** The storage key the carried choice is kept under. */
export const ROUTER_CHOICE_KEY = 'ipfs-router-port'

/** The part of `Storage` the choice uses. */
export type ChoiceStorage = Pick<Storage, 'getItem' | 'setItem'>

export interface OpenPortChoice {
  /** Reads the earlier choice when the page has not kept one yet. Resolves once the choice for this start is known. Never rejects. */
  readonly take: () => Promise<void>
  /** Whether the page may ask the router for a port now. Off until `take` has read a choice. */
  readonly on: () => boolean
}

/** The choice the host's values lend, or undefined when they cannot be read. */
async function lentChoice (ask: ValuesFetch): Promise<boolean | undefined> {
  try {
    const answer = await ask(OFFER_VALUES)
    if (answer.status !== 200) return undefined
    const { values } = (await answer.json() ?? {}) as { values?: unknown }
    const text = typeof values === 'object' && values !== null ? (values as Record<string, unknown>)[ROUTER_PORT_VALUE] : undefined
    return text === ROUTER_PORT_ON ? true : text === ROUTER_PORT_OFF ? false : undefined
  } catch {
    return undefined
  }
}

export function createOpenPortChoice ({ ask, storage, log = () => {} }: { readonly ask: ValuesFetch, readonly storage: ChoiceStorage, readonly log?: (line: string) => void }): OpenPortChoice {
  let allowed = false
  return {
    take: async () => {
      try {
        const kept = storage.getItem(ROUTER_CHOICE_KEY)
        if (kept === ROUTER_PORT_ON || kept === ROUTER_PORT_OFF) { allowed = kept === ROUTER_PORT_ON; return }
        const lent = await lentChoice(ask)
        allowed = lent === true
        if (lent === undefined) { log('[ipfs-node] the earlier choice of opening a port could not be read, so no port is asked for at this start'); return }
        storage.setItem(ROUTER_CHOICE_KEY, lent ? ROUTER_PORT_ON : ROUTER_PORT_OFF)
        log(`[ipfs-node] the earlier choice of opening a port is carried: ${lent ? 'on' : 'off'}`)
      } catch {
        allowed = false
      }
    },
    on: () => allowed
  }
}
