// The mark on a read the main process makes of a host a protocol serves, for its own purposes: installing or updating an
// app, a live-served app's file, an icon. The verifier's loopback server hands a request for a host the shell serves from
// a copy it keeps to the shell's handler for that host, and that handler may itself read the verifier; a read carrying
// this mark is the shell's own and is never handed back to it. A page cannot send the mark: it holds a secret chosen
// at random when this process started, which only the shell and the verifier host it starts are given.

import { ADDRESSES } from '../../protocols/address.js'
import { APP_PAGE_READ_HEADER, BACKGROUND_READ_HEADER, OWN_READ_HEADER } from './content-root.js'
import { requestHeader } from './own-site-request.js'
import type { RequestHeaders } from './own-site-request.js'
import { servedByVerifier } from './verifier-origin.js'

const TOKEN = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The secret the verifier host compares the mark with. Handed to it in its configuration and nowhere else. */
export function ownReadToken (): string {
  return TOKEN
}

/**
 * `headers` for a read of `url`, with the mark added when `url` is a name of the verifier that a front decided `content` and none answered with an address or for the engine,
 * or an address under the suffix, and left as given for every other host: the secret must reach no server but the verifier's own, and a name nobody has decided yet may still be
 * answered by a third party. An ordinary site's name is never marked, whatever a front decided, since no app the shell serves is at one.
 * `background: true` is for a read about no website (`BACKGROUND_READ_HEADER`) and `appPage: true` for a file a page of a live-served app asked for (`APP_PAGE_READ_HEADER`): either mark is
 * added only where the own-read mark is, and a copy of it among `headers` is dropped otherwise, so it never travels alone.
 */
export function asOwnRead (url: string, headers: Readonly<Record<string, string>> = {}, options: { readonly background?: true, readonly appPage?: true } = {}): Record<string, string> {
  const given = Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== BACKGROUND_READ_HEADER && name.toLowerCase() !== APP_PAGE_READ_HEADER))
  if (!servedByVerifier(url) || !mayCarryTheMark(url)) return given
  return { ...given, [OWN_READ_HEADER]: TOKEN, ...(options.background === true ? { [BACKGROUND_READ_HEADER]: '1' } : {}), ...(options.appPage === true ? { [APP_PAGE_READ_HEADER]: '1' } : {}) }
}

/** Whether a request with `headers` is the shell's own read of a file a page of a live-served app asked for: it carries that mark beside the run's secret, which no page is told. */
export function isAppPageRead (headers: RequestHeaders): boolean {
  return requestHeader(headers, OWN_READ_HEADER) === TOKEN && requestHeader(headers, APP_PAGE_READ_HEADER) === '1'
}

function mayCarryTheMark (url: string): boolean {
  return ADDRESSES.mayCarryOwnRead(new URL(url).hostname)
}

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
/** Chromium's own bound on one request's redirects. */
const MAX_HOPS = 20

/**
 * A GET that follows its redirects the way the address calls for. The network stack keeps a request's headers across a
 * redirect to any host, so a read that starts at a host the verifier serves, and therefore carries the mark, is followed
 * here: `send` is asked again for each hop, with that hop's own address. Any other read is left to the stack.
 */
export async function getByHop (url: string, send: (target: string, redirect: 'follow' | 'manual') => Promise<Response>): Promise<Response> {
  if (!servedByVerifier(url)) return await send(url, 'follow')
  let target = url
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const response = await send(target, 'manual')
    const location = REDIRECT_STATUSES.has(response.status) ? response.headers.get('location') : null
    if (location === null) return response
    const next = new URL(location, target)
    if (next.protocol !== 'https:' && next.protocol !== 'http:') throw new TypeError('redirected to an address that is not a web one')
    target = next.href
  }
  throw new TypeError('too many redirects')
}
