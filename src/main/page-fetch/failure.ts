// What a read that did not answer tells the page, from what stopped it. The fences of the public-read road and the guards of the session refuse in words that name nothing
// (`unavailable`, no `platformCode`): a page must not map this computer's network by what it is refused. Only a failure of the network itself carries the network's own code.
// Pure.
import { fail, isOrivonErrorLike } from '../../broker/errors.js'
import type { OrivonError } from '../../contracts/index.js'
import { ConnectedInside, ProxyInside, ReachRefused } from '../route/public-read/connection-watch.js'

/** How the read ended, from outside: its head deadline fired, or the page (or the transport for it) ended it. */
export interface ReadEnd {
  readonly timedOut: boolean
  readonly pageLeft: boolean
}

/** One wording for each way a read fails: what a page learns is the code, never why. */
export const WORDS = {
  refused: 'the address cannot be read',
  closed: 'the read was ended',
  timeout: 'the server did not answer in time',
  unreachable: 'the address could not be reached',
  routed: 'a read is not made for a caller that goes through its own proxy or tunnel',
  redirects: 'the address redirected too many times'
} as const

/** Chromium's code for a request a listener of the session cancelled: a fence of the session (a found domain off its carrier, the guard of a name the verifier serves) refused it, as it refuses a tab. */
const BLOCKED = 'ERR_BLOCKED_BY_CLIENT'
const NET_ERROR = /\bERR_[A-Z0-9_]{1,60}\b/

/** Chromium's code for a request to open a connection through a proxy that answered it with a refusal: the front of a name on the integration path says no that way, and the status it said it with does not reach the error. */
const TUNNEL_REFUSED = 'ERR_TUNNEL_CONNECTION_FAILED'

/** Whether `error` is the refusal of a front (`TUNNEL_REFUSED`). A record that names an address inside and a name none of whose addresses answers end the same way, so a page is told both as it is told a fence's refusal. */
export function isFrontRefusal (error: unknown): boolean {
  return error instanceof Error && error.message.includes(TUNNEL_REFUSED)
}

/** The `OrivonError` of a read that stopped on `error`. */
export function failureOf (error: unknown, end: ReadEnd): OrivonError {
  if (isOrivonErrorLike(error)) return error
  if (error instanceof ConnectedInside || error instanceof ProxyInside || error instanceof ReachRefused) return fail('unavailable', WORDS.refused)
  if (end.timedOut) return fail('timeout', WORDS.timeout)
  if (end.pageLeft) return fail('closed', WORDS.closed)
  const code = NET_ERROR.exec(error instanceof Error ? error.message : '')?.[0]
  if (code === BLOCKED) return fail('unavailable', WORDS.refused)
  return code === undefined ? fail('unreachable', WORDS.unreachable) : fail('unreachable', WORDS.unreachable, undefined, code)
}
