// The id a site gets for this browser: an HMAC of its own origin under the install id, so it is the same on every call and every restart,
// differs for every other origin, and says nothing of the install id it is made from. Pure but for `node:crypto`: the install id is injected.
import { createHmac } from 'node:crypto'
import { fail } from '../../broker/errors.js'

/** HMAC-SHA256 keyed by `installId` over `origin`, as 64 lower-case hex characters. */
export function clientIdFor (installId: string, origin: string): string {
  return createHmac('sha256', installId).update(origin).digest('hex')
}

/**
 * The lookup `orivon.app.clientId` reads. `installId` answers only while the person's acceptance of usage statistics is live; with none the call
 * rejects `unavailable`, which says nothing a page cannot already tell from the contract.
 */
export function createClientIdLookup (installId: () => Promise<string | undefined>): (origin: string) => Promise<string> {
  return async (origin) => {
    const id = await installId()
    if (id === undefined) throw fail('unavailable', 'this browser has no id for this site now')
    return clientIdFor(id, origin)
  }
}
