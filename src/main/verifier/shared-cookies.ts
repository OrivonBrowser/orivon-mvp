// Every content address is served at `<name>.<scheme>.orivon`, and to Chromium `<scheme>.orivon` is a site like any
// other: a cookie a page sets for it would be sent with every other such page, and enough of them make each request too
// large to answer. So no session that loads content sites keeps one, and no request to the verifier carries a cookie.
import type { Cookie, Session } from 'electron'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'

/** Whether `cookie` is set for a scheme's whole set of addresses (`.<scheme>.orivon`), or for all of them: a site's own, and one for its subdomains, is not. */
export function isSharedCookie (cookie: Cookie): boolean {
  if (cookie.domain?.startsWith('.') !== true) return false
  const labels = cookie.domain.slice(1).split('.')
  return labels.length <= 2 && labels[labels.length - 1] === ADDRESS_SUFFIX
}

/** The verifier reads no cookie, and a request with more than its server's header limit of them is refused before it is read. */
export function withoutCookieHeader (headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'cookie'))
}

/** Removes each shared cookie from `target`, as it is set and among those it already keeps. */
export function installSharedCookieGuard (target: Session): void {
  const remove = (cookie: Cookie): void => {
    if (!isSharedCookie(cookie)) return
    target.cookies.remove(`https://${(cookie.domain as string).slice(1)}${cookie.path ?? '/'}`, cookie.name)
      .catch((error: unknown) => { console.error('[verifier] removing a shared cookie failed:', error) })
  }
  target.cookies.on('changed', (_event, cookie, _cause, removed) => { if (!removed) remove(cookie) })
  target.cookies.get({})
    .then((kept) => { kept.forEach(remove) })
    .catch((error: unknown) => { console.error('[verifier] reading the cookies failed:', error) })
}
