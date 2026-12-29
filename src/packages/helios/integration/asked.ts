// Whether the person has asked for a page since the package last looked: the browser lends the hidden page the number of pages asked for
// (`../../../main/integration-host/pages-asked.ts`), answered at `OFFER_VALUES` to the page's own fetch. A wait after a failed
// checkpoint fetch ends for a person, never for a read made in the background. Pure: the fetch is handed in.
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import type { ValuesFetch } from './held.js'

/** The name of the lent text that holds the number. */
export const ASKED_VALUE = 'helios-pages-asked'
/** The number of sign-ins the person has given to the system's proxy, lent the same way: a wait after a failure ends at once for one. */
export const SIGNED_IN_VALUE = 'helios-proxy-sign-ins'

/** True when the lent number `value` (the pages asked for, unless named) rose since the last call; false at the first call, before which there is no wait to end, and whenever the number cannot be read. Never rejects. */
export function askedSince (ask: ValuesFetch, value: string = ASKED_VALUE): () => Promise<boolean> {
  let seen: number | undefined
  return async () => {
    try {
      const answer = await ask(OFFER_VALUES)
      if (answer.status !== 200) return false
      const { values } = (await answer.json() ?? {}) as { values?: Record<string, unknown> }
      const count = Number(values?.[value])
      if (!Number.isSafeInteger(count)) return false
      const more = seen !== undefined && count > seen
      seen = count
      return more
    } catch {
      return false
    }
  }
}
