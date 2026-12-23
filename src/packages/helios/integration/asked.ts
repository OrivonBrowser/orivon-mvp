// Whether the person has asked for a page since the package last looked: the browser lends the hidden page the number of pages asked for
// (`../../../main/integration-host/pages-asked.ts`), answered at `OFFER_VALUES` to the page's own fetch. A wait after a failed
// checkpoint fetch ends for a person, never for a read made in the background. Pure: the fetch is handed in.
import { OFFER_VALUES } from '../../../integrations/host-offer-wire.js'
import type { ValuesFetch } from './held.js'

/** The name of the lent text that holds the number. */
export const ASKED_VALUE = 'helios-pages-asked'

/** True when a page was asked for since the last call; false at the first call, before which there is no wait to end, and whenever the number cannot be read. Never rejects. */
export function askedSince (ask: ValuesFetch): () => Promise<boolean> {
  let seen: number | undefined
  return async () => {
    try {
      const answer = await ask(OFFER_VALUES)
      if (answer.status !== 200) return false
      const { values } = (await answer.json() ?? {}) as { values?: Record<string, unknown> }
      const count = Number(values?.[ASKED_VALUE])
      if (!Number.isSafeInteger(count)) return false
      const more = seen !== undefined && count > seen
      seen = count
      return more
    } catch {
      return false
    }
  }
}
