// The id a site gets for this computer: an HMAC of its own origin under the install id, so it is the same on every call and every restart, in every
// profile and after a reinstall, differs for every other origin, and lets no site recover the install id it is made from. The statistics server holds the
// install id, so it can compute any site's value; a site cannot compute another's. Pure but for `node:crypto`: the install id is injected.
import { createHmac } from 'node:crypto'
import { fail } from '../../broker/errors.js'
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'

/** Prefixed to the origin, so a value made under the install id for another purpose can never equal one of these. */
export const CLIENT_ID_DOMAIN = 'orivon-client-id-v1'

/**
 * HMAC-SHA256 with the install id (as UTF-8) as the key over `CLIENT_ID_DOMAIN`, a NUL byte and `origin`, as 64 lower-case hex characters.
 * `origin` is the isolation key the grant is checked under (`isolationKeyFromUrl`), which `createClientIdLookup` makes of what it is given.
 */
export function clientIdFor (installId: string, origin: string): string {
  return createHmac('sha256', installId).update(`${CLIENT_ID_DOMAIN}\0${origin}`).digest('hex')
}

/**
 * The lookup `orivon.app.clientId` reads. `installId`, told the site's key, answers only while the person's acceptance of usage statistics is live and covers that site; else the call
 * rejects `unavailable`, which says nothing a page cannot already tell from the contract. The origin is reduced to the key `app.heldSync` checks the
 * grant under before it is hashed, so the id and the grant cannot name two different sites. A private window never answers, whatever the
 * statistics say: the id would link the private session to the computer.
 */
export function createClientIdLookup (installId: (site: string) => Promise<string | undefined>, privateSession = false): (origin: string) => Promise<string> {
  return async (origin) => {
    const key = isolationKeyFromUrl(origin)
    if (key === null) throw fail('invalid', 'this page has no origin an id can be made for')
    if (privateSession) throw fail('unavailable', 'this computer has no id for this site now')
    const id = await installId(key)
    if (id === undefined) throw fail('unavailable', 'this computer has no id for this site now')
    return clientIdFor(id, key)
  }
}
