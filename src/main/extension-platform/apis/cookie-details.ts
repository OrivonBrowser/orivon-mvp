// What `chrome.cookies` is handed and what it hands back. Pure.
import type { Cookie, CookiesGetFilter, CookiesSetDetails } from 'electron'

const TEXT_FIELDS = ['url', 'name', 'value', 'domain', 'path'] as const

export interface Details extends CookiesGetFilter {
  value?: string
  expirationDate?: number
  sameSite?: CookiesSetDetails['sameSite']
}

const SAME_SITE: ReadonlySet<unknown> = new Set(['unspecified', 'no_restriction', 'lax', 'strict'])

/** A copy of the fields a cookie call may name, each of the right kind. A text field that is no string is refused: the
 * store would read it as absent, and a filter without one covers more than was asked for. */
export function readDetails (method: string, given: unknown): Details {
  if (typeof given !== 'object' || given === null || Array.isArray(given)) throw new TypeError(`cookies.${method}: the details must be an object with string fields`)
  const source = given as Record<string, unknown>
  const details: Details = {}
  for (const field of TEXT_FIELDS) {
    const value = source[field]
    if (value === undefined || value === null) continue
    if (typeof value !== 'string') throw new TypeError(`cookies.${method}: '${field}' must be a string`)
    details[field] = value
  }
  const { secure, session, httpOnly, expirationDate, sameSite } = source
  if (typeof secure === 'boolean') details.secure = secure
  if (typeof session === 'boolean') details.session = session
  if (typeof httpOnly === 'boolean') details.httpOnly = httpOnly
  if (typeof expirationDate === 'number' && Number.isFinite(expirationDate)) details.expirationDate = expirationDate
  if (SAME_SITE.has(sameSite)) details.sameSite = sameSite as NonNullable<CookiesSetDetails['sameSite']>
  return details
}

export type ChromeCookie = Cookie & { domain: string, path: string, hostOnly: boolean, secure: boolean, httpOnly: boolean, session: boolean, storeId: string }

/** There is one cookie store in a session. */
export const STORE_ID = '0'

export function chromeCookie (cookie: Cookie): ChromeCookie {
  return {
    ...cookie,
    domain: cookie.domain ?? '',
    path: cookie.path ?? '',
    hostOnly: cookie.hostOnly === true,
    secure: cookie.secure === true,
    httpOnly: cookie.httpOnly === true,
    session: cookie.session === true,
    storeId: STORE_ID
  }
}

/** The address a cookie is judged on; undefined for one without a domain. */
export function cookieAddress (cookie: ChromeCookie): string | undefined {
  const domain = cookie.domain.startsWith('.') ? cookie.domain.slice(1) : cookie.domain
  return domain === '' ? undefined : `${cookie.secure ? 'https' : 'http'}://${domain}${cookie.path}`
}

/** Chrome's causes: an insert, however Electron names it, is `explicit`. */
export function chromeCause (cause: string): string {
  if (cause === 'expired-overwrite') return 'expired_overwrite'
  return cause.startsWith('inserted') ? 'explicit' : cause
}
