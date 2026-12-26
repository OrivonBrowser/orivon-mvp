// `chrome.cookies`, over the session's own cookie store. The permission is the router's check; which cookies an
// extension reaches is its host access, asked here for every address.
import type { Cookie, CookiesGetFilter, CookiesSetDetails, Extension } from 'electron'
import { extensionPolicy } from '../policy.js'
import type { CallHandler, PlatformCore } from '../types.js'
import { STORE_ID, chromeCause, chromeCookie, cookieAddress, readDetails } from './cookie-details.js'
import type { ChromeCookie, Details } from './cookie-details.js'

function mayUse (extension: Extension, url: string): boolean {
  return extensionPolicy().mayUseCookies(extension.manifest, url, extension.id)
}

/** The address a call names, as the store is to be given it: the very text that was checked. */
function addressOf (method: string, extension: Extension, details: Details): string {
  const given = details.url
  if (given === undefined) throw new TypeError(`cookies.${method}: 'url' must be a string`)
  const url = URL.canParse(given) ? new URL(given).href : undefined
  if (url === undefined || !mayUse(extension, url)) throw new Error(`cookies.${method}: no host access to '${given}'`)
  return url
}

export function installCookies (core: PlatformCore): void {
  const { session, router, record } = core
  const { cookies } = session
  const handle = (method: string, run: CallHandler): void => { router.handle(`cookies.${method}`, run, { permission: 'cookies' }) }

  handle('get', async ({ extension }, given: unknown) => {
    const details = readDetails('get', given)
    const url = addressOf('get', extension, details)
    const [found] = await cookies.get(details.name === undefined ? { url } : { url, name: details.name })
    return found === undefined ? null : chromeCookie(found)
  })

  handle('getAll', async ({ extension }, given: unknown) => {
    const { url, name, domain, path, secure, session: sessionOnly } = readDetails('getAll', given)
    const filter: CookiesGetFilter = JSON.parse(JSON.stringify({ url, name, domain, path, secure, session: sessionOnly })) as CookiesGetFilter
    const found: Cookie[] = await cookies.get(filter)
    return found.map(chromeCookie).filter((cookie: ChromeCookie) => {
      const address = cookieAddress(cookie)
      return address !== undefined && mayUse(extension, address)
    })
  })

  handle('set', async ({ extension }, given: unknown) => {
    const details = readDetails('set', given)
    const written = { ...details, url: addressOf('set', extension, details) }
    await cookies.set(written as CookiesSetDetails)
    const [found] = await cookies.get(written)
    return found === undefined ? null : chromeCookie(found)
  })

  handle('remove', async ({ extension }, given: unknown) => {
    const details = readDetails('remove', given)
    const url = addressOf('remove', extension, details)
    if (details.name === undefined) return null
    try {
      await cookies.remove(url, details.name)
    } catch (error) {
      console.error('[extensions] could not remove a cookie:', error)
      return null
    }
    return { url: details.url, name: details.name, storeId: STORE_ID }
  })

  handle('getAllCookieStores', () => [{ id: STORE_ID, tabIds: record.tabs().map((tab) => tab.id) }])

  cookies.on('changed', (_event, cookie, cause, removed) => {
    try {
      router.send(undefined, 'cookies.onChanged', { removed, cookie: chromeCookie(cookie), cause: chromeCause(cause) })
    } catch (error) {
      console.error('[extensions] could not tell of a cookie change:', error)
    }
  })
}
