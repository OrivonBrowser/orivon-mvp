// What a proxy said when it was asked to connect to a site and could not, as fixed words. The proxy answered, so the tunnel worked and the site is why not: a `CONNECT`
// the front answers with a failure drops its body, so the sheet over the tab would blame the tunnel, and the front notes the proxy's reply for the host and port and the sheet
// asks. A plain http request has a body to answer with, so the front's own page for it says the same words. A word and a sentence name no site, address or proxy. Pure: no `electron`.

import { SOCKS5_REPLY } from '../../broker/route/socks5.js'

/** What the proxy answered: the site refused the connection, or neither it nor the way to it could be reached. */
export type SiteRefusalWord = 'site-refused' | 'site-unreachable'

/** Every word, for a check of what a page was told. */
export const SITE_REFUSAL_WORDS: readonly SiteRefusalWord[] = ['site-refused', 'site-unreachable']

/** Whether `value` is one of the words. */
export function isSiteRefusalWord (value: unknown): value is SiteRefusalWord {
  return SITE_REFUSAL_WORDS.includes(value as SiteRefusalWord)
}

/**
 * The word for a reply code of a proxy that refused a `CONNECT` (RFC 1928 section 6), or undefined for one that says nothing of the site: the proxy's own failure, its rules,
 * a command or an address type it does not take, or a code that is no reply.
 */
export function siteWordOfReply (reply: number): SiteRefusalWord | undefined {
  switch (reply) {
    case SOCKS5_REPLY.ConnectionRefused:
      return 'site-refused'
    case SOCKS5_REPLY.NetworkUnreachable:
    case SOCKS5_REPLY.HostUnreachable:
    case SOCKS5_REPLY.TTLExpired:
      return 'site-unreachable'
    default:
      return undefined
  }
}

/** The title over the sentence, on the sheet and on the front's page. */
export const SITE_REFUSAL_TITLE = 'This site can\'t be reached'

const SITE_REFUSED = 'The tunnel tried to reach this site, and the site refused the connection.'

/** What a person is told for `word`. A page that is already plain http (`plain`) is not told to open the address over plain http. */
export function siteRefusalSentence (word: SiteRefusalWord, plain = false): string {
  switch (word) {
    case 'site-refused':
      return plain ? SITE_REFUSED : `${SITE_REFUSED} If the site serves its pages over plain http, open the address with http:// in front.`
    case 'site-unreachable':
      return 'The tunnel could not reach this site. It may be down, or the address may have a typing mistake.'
  }
}

/** How long a reply is remembered for the sheet, and how many hosts are. */
export const SITE_REFUSAL_MEMORY_MS = 30_000
export const SITES_REMEMBERED = 256

export interface SiteRefusals {
  /** Notes what the proxy answered for `host` on `port`. A reply that says nothing of the site, and undefined (the connection was carried, or failed another way), leave no word: the newest answer is the one kept. */
  readonly note: (host: string, port: number, reply: number | undefined) => void
  /** The word noted for `host` and `port` in the last half minute. */
  readonly reasonFor: (host: string, port: number) => SiteRefusalWord | undefined
}

const keyOf = (host: string, port: number): string => `${host.toLowerCase().replace(/\.$/, '')}:${String(port)}`

export function createSiteRefusals (now: () => number = Date.now): SiteRefusals {
  const seen = new Map<string, { readonly word: SiteRefusalWord, readonly at: number }>()
  return {
    note: (host, port, reply) => {
      const key = keyOf(host, port)
      seen.delete(key)
      const word = reply === undefined ? undefined : siteWordOfReply(reply)
      if (word === undefined) return
      seen.set(key, { word, at: now() })
      while (seen.size > SITES_REMEMBERED) seen.delete(seen.keys().next().value as string)
    },
    reasonFor: (host, port) => {
      const entry = seen.get(keyOf(host, port))
      return entry !== undefined && now() - entry.at < SITE_REFUSAL_MEMORY_MS ? entry.word : undefined
    }
  }
}
