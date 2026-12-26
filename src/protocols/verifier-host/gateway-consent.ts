// The person's yes to loading a site through a source set to Ask, for ONE load. The yes is made by following the link on the
// error page the host served for that site (a token only that page was given, an HMAC of the site, the tab's route and the row it offers),
// waits a short while for the load that follows the press to ask for it, and is used up by the first walk that stops at that row.
// Nothing is remembered: the next load of the site asks again, and an unused yes is gone after a minute. Memory only.

import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FetchRoute } from './protocol.js'

/** Where the error page's button leads, as `?source=<row>&token=<token>&to=<path>`. A path under this prefix is never a site's own file. */
export const CONSENT_PATH = '/.orivon/load-through'

/** How long a yes waits for the load that follows the press: the redirect, the name's resolution and the node's own wait for peers fit within it. */
export const CONSENT_LIFE_MS = 60_000

/**
 * What a yes is kept under: the site, and the route of the tab that gave it, so a yes given in a tunnel is never spent by a direct load, which
 * would show a source the computer's own address.
 */
export function consentKey (partition: string, route: FetchRoute): string
export function consentKey (partition: string | undefined, route: FetchRoute): string | undefined
export function consentKey (partition: string | undefined, route: FetchRoute): string | undefined {
  return partition === undefined || route === 'direct' ? partition : `${route} ${partition}`
}

export class SourceConsent {
  private readonly key = randomBytes(32)
  /** The sites (origins) with a yes not used yet: the row it is for, and when it was given. */
  private readonly given = new Map<string, { readonly row: string, readonly at: number }>()
  /** How many yeses to each row each site's loads have used, so that the token of a used one is no more the site's. */
  private readonly used = new Map<string, number>()

  constructor (private readonly now: () => number = Date.now) {}

  /** The token the error page of `partition` carries for `row`; it proves the request that follows came from that page. A token for one row never grants another, and the load that uses its yes spends it. */
  tokenFor (partition: string, row: string): string {
    return createHmac('sha256', this.key).update(partition).update('\0').update(row).update('\0').update(String(this.used.get(`${partition}\0${row}`) ?? 0)).digest('base64url')
  }

  /** Records the yes for `row` when `token` is the one `tokenFor(partition, row)` gave. */
  grant (partition: string | undefined, row: string, token: string | null): boolean {
    if (partition === undefined || token === null) return false
    const expected = Buffer.from(this.tokenFor(partition, row))
    const given = Buffer.from(token)
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false
    this.given.set(partition, { row, at: this.now() })
    return true
  }

  /** The row the site has a yes for that no load has used yet, without using it. */
  pending (partition: string | undefined): string | undefined {
    const yes = partition === undefined ? undefined : this.given.get(partition)
    return yes !== undefined && this.now() - yes.at <= CONSENT_LIFE_MS ? yes.row : undefined
  }

  /** Uses up the yes for `row` of the site (origin) this mount is for, if it has one that is still fresh; true at most once per press. A yes for another row is left for the walk that stops there. */
  take (partition: string | undefined, row: string): boolean {
    if (partition === undefined) return false
    const yes = this.given.get(partition)
    if (yes === undefined || yes.row !== row) return false
    this.given.delete(partition)
    const spent = `${partition}\0${row}`
    this.used.set(spent, (this.used.get(spent) ?? 0) + 1)
    return this.now() - yes.at <= CONSENT_LIFE_MS
  }
}
