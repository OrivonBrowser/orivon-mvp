// What the sheet over a tab says when a load fails with Chromium's code for a tunnel or proxy that did not connect. A `CONNECT` answered with a failure drops its
// body, so a front's own words never reach the page, and "the tunnel did not carry this page" is false when the session has no tunnel, and the request may have reached
// the computer's proxy, or when the tunnel's proxy answered that the site is why not. The bridge notes why it refused each host and port, the fronts that carry names note
// why they refused a name (`../name-refusals.ts`), a tunnel's front notes what its proxy answered for a site (`../site-refusals.ts`), and the sheet asks. Pure: no `electron`.

import { isNameRefusalWord, nameRefusalSentence } from '../name-refusals.js'
import type { NameRefusalWord } from '../name-refusals.js'
import type { RefusalWord } from '../name-relay/relay-failures.js'
import { isSiteRefusalWord, SITE_REFUSAL_TITLE, siteRefusalSentence } from '../site-refusals.js'
import type { SiteRefusalWord } from '../site-refusals.js'
import { BRIDGE_SIGN_IN } from './bridge-opener.js'
import { TUNNEL_GONE_TITLE, tunnelGoneSentence } from '../tunnel-gone.js'

/** Why a front did not carry a connection: one of the relay's words, a name's, what a tunnel's proxy answered for a site, or `carry` for a failure of a session on a front that nothing was noted for. */
export type BridgeSheetWord = RefusalWord | NameRefusalWord | SiteRefusalWord | TunnelGoneWord | 'carry'

/** The one word that carries a name: the tunnel a session goes through, which cannot be used now. */
export type TunnelGoneWord = `${typeof TUNNEL_GONE}${string}`
const TUNNEL_GONE = 'tunnel-gone:'
const isTunnelGoneWord = (value: unknown): value is TunnelGoneWord => typeof value === 'string' && value.startsWith(TUNNEL_GONE)

/** Chromium's codes for a `CONNECT` answered with a failure and for a proxy that could not be used. */
const TUNNEL_FAILED = -111
const PROXY_FAILED = -130
/** What a request the browser cancelled itself reports: the stamp cancels the load of a site it holds back when no front decided its name. */
const BLOCKED_BY_CLIENT = -20

const COMPUTER_PROXY = 'your computer\'s proxy'

/** What a person is told for `word`; none of it names a site, an address or a proxy. */
export function bridgeSentence (word: BridgeSheetWord): string {
  if (isTunnelGoneWord(word)) return tunnelGoneSentence(word.slice(TUNNEL_GONE.length))
  if (isNameRefusalWord(word)) return nameRefusalSentence(word)
  if (isSiteRefusalWord(word)) return siteRefusalSentence(word)
  switch (word) {
    case 'sign-in':
      return BRIDGE_SIGN_IN
    case 'unreachable':
      return `Orivon could not connect to this site by the road ${COMPUTER_PROXY} settings give for it.`
    case 'refused':
      return `Orivon, or ${COMPUTER_PROXY}, would not carry this connection.`
    case 'not-found':
      return 'No address was found for this site.'
    case 'inside':
      return 'This site\'s address means this computer or its network, so Orivon did not connect to it.'
    case 'unsure':
      return 'Orivon could not tell which proxy your computer uses for this site, so it sent nothing. Try again.'
    case 'no-answer':
    case 'anonymity':
    case 'unpinned':
    case 'carry':
      return `The connection through ${COMPUTER_PROXY} did not carry this page. Check your computer's proxy settings, or try again.`
  }
}

/** The title over the sentence: a sign-in is not a site that cannot be reached. */
export function bridgeTitle (word: BridgeSheetWord): string {
  if (isTunnelGoneWord(word)) return TUNNEL_GONE_TITLE
  if (isNameRefusalWord(word)) return 'This name was not opened'
  if (isSiteRefusalWord(word)) return SITE_REFUSAL_TITLE
  return word === 'sign-in' ? 'Your proxy asks for a sign-in' : 'This site can\'t be reached'
}

export interface BridgeSheetSource {
  /** What the bridge, a front that carries names or a tunnel's front noted for the host and port, in the last half minute. */
  readonly reasonFor: (host: string, port: number) => RefusalWord | NameRefusalWord | SiteRefusalWord | undefined
  /** Whether `session` was last set to a front of Orivon's that carries its names: the bridge, the composed script, a copy of the system's rules or the system's script wrapped. */
  readonly onBridge: (session: object) => boolean
  /** The name of the tunnel `session` goes through when that tunnel cannot be used now; undefined otherwise. */
  readonly goneTunnel?: (session: object) => string | undefined
}

let source: BridgeSheetSource | undefined

/** Called once at start by whoever runs the bridge. */
export function setBridgeSheetSource (next: BridgeSheetSource | undefined): void {
  source = next
}

/** Whether `value` is a word of this sheet. */
export function isBridgeSheetWord (value: unknown): value is BridgeSheetWord {
  return value === 'carry' || isTunnelGoneWord(value) || isNameRefusalWord(value) || isSiteRefusalWord(value) || value === 'not-found' || value === 'no-answer' || value === 'sign-in' || value === 'refused' || value === 'unreachable' || value === 'inside' || value === 'anonymity' || value === 'unsure' || value === 'unpinned'
}

/** The word a front noted for a name it refused, if it noted one for `url`. */
function nameWordFor (url: string): NameRefusalWord | undefined {
  try {
    const { protocol, hostname, port } = new URL(url)
    const found = source?.reasonFor(hostname, port === '' ? (protocol === 'http:' ? 80 : 443) : Number(port))
    return isNameRefusalWord(found) ? found : undefined
  } catch {
    return undefined
  }
}

/**
 * Why a front did not carry the load of `url` that failed with `code` in a tab of `session`; undefined for any other failure. A word noted for the host is that word; a
 * session on a front that failed with no word noted is `carry`; a session that is not on a front gets only a front's word for a name it refused, and what its tunnel's proxy answered for a site.
 */
export function bridgeSheetWordFor (session: object, url: string, code: number): BridgeSheetWord | undefined {
  if (source === undefined || (code !== TUNNEL_FAILED && code !== PROXY_FAILED && code !== BLOCKED_BY_CLIENT)) return undefined
  if (code === BLOCKED_BY_CLIENT) return nameWordFor(url)
  const gone = source.goneTunnel?.(session)
  if (gone !== undefined) return `${TUNNEL_GONE}${gone}`
  const onFront = source.onBridge(session)
  try {
    const { protocol, hostname, port } = new URL(url)
    if (hostname === '') return onFront ? 'carry' : undefined
    const found = source.reasonFor(hostname.startsWith('[') ? hostname.slice(1, -1) : hostname, port === '' ? (protocol === 'http:' ? 80 : 443) : Number(port))
    // A session on a tunnel of its own has no `carry` to explain, but a front's own word for a name it refused is true there too, and so is what its proxy answered for a site.
    if (!onFront) return isNameRefusalWord(found) || isSiteRefusalWord(found) ? found : undefined
    return found ?? 'carry'
  } catch {
    return onFront ? 'carry' : undefined
  }
}
