// Deleting what one origin stored. Electron's `clearData` filters cookies by registrable domain, which would reach
// every site under it (and every content site of a scheme, all of them under `<scheme>.orivon`), so cookies go by exact host.
import type { Session } from 'electron'
import { cookieHost } from './cookie-list.js'
import type { CookieLike } from './cookie-list.js'
import { removeCookies } from './cookie-runner.js'
import type { CookieJar } from './cookie-runner.js'

/** A session as far as its stored data goes. */
export type StoredDataSession = Pick<Session, 'clearData'> & { readonly cookies: CookieJar }

/** Every kind `clearData` can remove but cookies. */
export const DATA_WITHOUT_COOKIES = ['backgroundFetch', 'cache', 'downloads', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL'] as const

export function hostsOf (origins: readonly string[]): ReadonlySet<string> {
  return new Set(origins.map((origin) => new URL(origin).hostname.replace(/^\[|\]$/g, '')))
}

/** Removes the cookies `picks` chooses, and throws when the jar cannot be read or one stays. */
export async function removeCookiesWhere (jar: CookieJar, picks: (host: string) => boolean): Promise<void> {
  const all: readonly CookieLike[] = await jar.get({})
  const failed = await removeCookies(jar, all.filter((cookie) => picks(cookieHost(cookie))))
  if (failed > 0) throw new Error(`${failed.toString()} cookies could not be removed`)
}

/** Everything `origin` stored in `session`: its storage by origin, and the cookies of its host and no other. */
export async function clearOriginData (session: StoredDataSession, origin: string): Promise<void> {
  await session.clearData({ origins: [origin], dataTypes: [...DATA_WITHOUT_COOKIES] })
  const hosts = hostsOf([origin])
  await removeCookiesWhere(session.cookies, (host) => hosts.has(host))
}
