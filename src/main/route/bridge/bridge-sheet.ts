// What the sheet over a tab says when a load in a session set to the bridge fails with Chromium's code for a tunnel or proxy that did not connect. A
// `CONNECT` answered with a failure drops its body, so the bridge's own words never reach the page, and "the tunnel did not carry this page" is false
// there: the session has no tunnel, and the request may have reached the computer's proxy. The bridge notes why it refused each host and port, and the
// sheet asks. Pure: no `electron`.

import type { RefusalWord } from '../name-relay/relay-failures.js'
import { BRIDGE_SIGN_IN } from './bridge-opener.js'

/** Why the bridge did not carry a connection: one of the relay's words, or `carry` for a failure of a session on the bridge that the bridge noted nothing for. */
export type BridgeSheetWord = RefusalWord | 'carry'

/** Chromium's codes for a `CONNECT` answered with a failure and for a proxy that could not be used. */
const TUNNEL_FAILED = -111
const PROXY_FAILED = -130

const COMPUTER_PROXY = 'your computer\'s proxy'

/** What a person is told for `word`; none of it names a site, an address or a proxy. */
export function bridgeSentence (word: BridgeSheetWord): string {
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
  return word === 'sign-in' ? 'Your proxy asks for a sign-in' : 'This site can\'t be reached'
}

export interface BridgeSheetSource {
  /** What the bridge noted for the host and port, in the last half minute. */
  readonly reasonFor: (host: string, port: number) => RefusalWord | undefined
  /** Whether `session` was last set to the bridge. */
  readonly onBridge: (session: object) => boolean
}

let source: BridgeSheetSource | undefined

/** Called once at start by whoever runs the bridge. */
export function setBridgeSheetSource (next: BridgeSheetSource | undefined): void {
  source = next
}

/** Whether `value` is a word of this sheet. */
export function isBridgeSheetWord (value: unknown): value is BridgeSheetWord {
  return value === 'carry' || value === 'not-found' || value === 'no-answer' || value === 'sign-in' || value === 'refused' || value === 'unreachable' || value === 'inside' || value === 'anonymity' || value === 'unsure' || value === 'unpinned'
}

/**
 * Why the bridge did not carry the load of `url` that failed with `code` in a tab of `session`; undefined for any other failure and for a session that is not on
 * the bridge. A word the bridge noted for the host is that word; a session on the bridge that failed with no word noted is `carry`.
 */
export function bridgeSheetWordFor (session: object, url: string, code: number): BridgeSheetWord | undefined {
  if (source === undefined || (code !== TUNNEL_FAILED && code !== PROXY_FAILED) || !source.onBridge(session)) return undefined
  try {
    const { protocol, hostname, port } = new URL(url)
    if (hostname === '') return 'carry'
    const found = source.reasonFor(hostname.startsWith('[') ? hostname.slice(1, -1) : hostname, port === '' ? (protocol === 'http:' ? 80 : 443) : Number(port))
    return found ?? 'carry'
  } catch {
    return 'carry'
  }
}
