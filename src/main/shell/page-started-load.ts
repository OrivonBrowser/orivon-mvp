// A navigation a page started and main loads again reaches Chromium with no initiator, as a typed address does, so it
// would send `SameSite=Strict` cookies for a page of another site. Those are taken off that one load, its redirects
// included. The handler is there only while the load is, so no other request passes through main for it.
import type { WebContents } from 'electron'
import { sameSite } from '../privacy/site-of.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'

const ORDER = 0

/** The page whose navigation is under way in each tab, until it commits or the tab stops loading. */
const starters = new WeakMap<WebContents, string>()

/** Notes that the page at `from` started the navigation `wc` is making. */
export function noteStarter (wc: WebContents, from: string): void {
  starters.set(wc, from)
}

/** The page whose navigation `wc` is making, which a redirect does not name; undefined for one the browser started. */
export function starterOf (wc: WebContents): string | undefined {
  return starters.get(wc)
}

/** The navigation of `wc` is over, committed, or replaced by one of the browser's: the next one names its own. */
export function forgetStarter (wc: WebContents): void {
  starters.delete(wc)
}

/** `header` without the cookies of `strict`, matched by name and value: a laxer cookie of the same name stays. */
export function withoutStrictCookies (header: string, strict: ReadonlyArray<{ readonly name: string, readonly value: string }>): string {
  const dropped = new Set(strict.map(({ name, value }) => name === '' ? value : `${name}=${value}`))
  return header.split('; ').filter((pair) => !dropped.has(pair)).join('; ')
}

/** Whether a page at `from` starting a load of `url` is another site's doing: a web page of another scheme or registrable domain. */
export function fromAnotherSite (from: string | undefined, url: string): boolean {
  if (from === undefined || !/^https?:/.test(from) || !URL.canParse(url) || url.startsWith('about:')) return false
  return new URL(from).protocol !== new URL(url).protocol || !sameSite(from, url)
}

/** Call as `wc` starts loading `url`, when `from` is the page whose navigation this load stands in for. */
export function loadForPage (wc: WebContents, from: string | undefined, url: string): void {
  if (!fromAnotherSite(from, url)) return
  const target = wc.session
  let request: number | undefined
  const handle = webRequestOwnerFor(target).onBeforeSendHeaders(ORDER, { urls: ['*://*/*'], types: ['mainFrame'] }, () => true, async (details, current) => {
    if (details.webContentsId !== wc.id || details.resourceType !== 'mainFrame' || (request ??= details.id) !== details.id) return current
    const header = current.requestHeaders?.['Cookie']
    if (header === undefined) return current
    const cookies = await target.cookies.get({ url: details.url })
    const rest = withoutStrictCookies(header, cookies.filter(({ sameSite: mode }) => mode === 'strict'))
    const { Cookie: _sent, ...others } = current.requestHeaders ?? {}
    return { ...current, requestHeaders: rest === '' ? others : { ...others, Cookie: rest } }
  })
  const done = (): void => {
    handle.remove()
    wc.removeListener('did-navigate', done)
    wc.removeListener('did-stop-loading', stopped)
    wc.removeListener('destroyed', done)
  }
  // A view given its old history stops one load before it starts this one.
  const stopped = (): void => { if (request !== undefined) done() }
  wc.on('did-navigate', done)
  wc.on('did-stop-loading', stopped)
  wc.on('destroyed', done)
}
