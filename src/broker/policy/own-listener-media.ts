// What a page that holds a `tcp.listen` grant may load from loopback: a port its own listener holds right
// now, and, for a request it makes itself (`fetch`, a beacon, a WebSocket), a port it was granted a
// connection to (ADR-0069). Pure, like the rest of this directory; the
// Electron half that asks it is ../../main/sessions/own-listener-media-gate.ts.
//
// T12 reads the same with this in place. `*:*` still never reaches loopback through the broker, and a
// app's page still cannot load an image or media from a loopback service it did not open itself:
// the only new reach is to a port the broker handed this origin a listener on.

import type { Pattern } from '../../contracts/index.js'
import { connectSrcAdmits } from './connect-src.js'
import { isLoopbackHost, originFromUrl } from './origin.js'

/** The spellings the page's CSP admits (`media-src`/`img-src` in loader/serve/csp.ts), which a listener answers. */
const OWN_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1'])

/** Whether `url` names a loopback host by name or by any literal spelling; false for what is not a URL. */
export function isLoopbackUrl (url: string): boolean {
  let host: string
  try {
    host = new URL(url).hostname
  } catch {
    return false
  }
  return isLoopbackHost(host)
}

/**
 * Which document made a request: a web page (`http:`/`https:`, the only schemes an app's origin has),
 * a page of another kind (a local file, an extension, one of the shell's own pages) that no listen
 * grant can attach to, or no page at all (the browser's own fetch for a page).
 */
export type RequestingDocument =
  | { readonly kind: 'web', readonly origin: string }
  | { readonly kind: 'not-web' }
  | { readonly kind: 'unknown' }

/** The part of a frame `requestingDocumentOf` reads: Electron's `WebFrameMain` has it, and a test can build it. */
export interface FrameLike {
  readonly url: string
  /** The security origin, which a blank popup has from the page that opened it. */
  readonly origin?: string
  readonly parent: FrameLike | null
}

/** A `blob:` URL carries its creator's origin after the scheme. */
function webOriginOf (url: string): string | null {
  return originFromUrl(url.startsWith('blob:') ? url.slice('blob:'.length) : url)
}

/**
 * The document a request came from. A frame with no web address of its own (`about:blank`, a
 * `srcdoc`, a `blob:` it made) belongs to the first ancestor that has one, and then to the web origin
 * it runs in, which covers a blank popup, a top frame of its own. A request with neither is from a page
 * of another kind, and one with no frame at all is unknown.
 */
export function requestingDocumentOf (frame: FrameLike | null | undefined): RequestingDocument {
  if (frame === null || frame === undefined) return { kind: 'unknown' }
  try {
    for (let current: FrameLike | null = frame; current !== null; current = current.parent) {
      const origin = webOriginOf(current.url)
      if (origin !== null) return { kind: 'web', origin }
    }
    const inherited = frame.origin === undefined ? null : originFromUrl(frame.origin)
    if (inherited !== null) return { kind: 'web', origin: inherited }
  } catch {
    // A frame destroyed mid-request throws when read: it cannot be attributed.
    return { kind: 'unknown' }
  }
  return { kind: 'not-web' }
}

export interface OwnListenerMediaRequest {
  readonly document: RequestingDocument
  readonly url: string
  /** Whether that origin holds a live `tcp.listen.local` or `tcp.listen.network` grant. */
  readonly holdsListenGrant: boolean
  /** Whether that origin's own listener holds this port right now. */
  readonly holdsPort: (port: number) => boolean
  /** The origin's live connect grants, for a request the page's `connect-src` governs; absent for any other, which no connect grant opens a port to. */
  readonly connects?: ConnectGrants
}

/** The patterns `connect-src` is built from: the live `tcp.connect` grant, and the live `https.connect` grant. */
export interface ConnectGrants {
  readonly tcp: readonly Pattern[]
  readonly https: readonly Pattern[]
}

const DEFAULT_PORTS: Readonly<Record<string, number>> = { 'http:': 80, 'https:': 443, 'ws:': 80, 'wss:': 443 }

/** Whether a grant names this host and port itself. The same sources `connect-src` lists, so a `*` host, which never means this computer, opens nothing here. */
function connectGranted (grants: ConnectGrants, protocol: string, host: string, port: number): boolean {
  return connectSrcAdmits(grants.tcp, host, port) || (protocol === 'https:' && connectSrcAdmits(grants.https, host, port))
}

/**
 * `cancel` for a loopback request the page has no right to; `allow` for every request this gate has
 * no opinion on, which is every request that is not loopback and every loopback one from a page that
 * holds no listen grant (its CSP never admitted loopback, so nothing changed for it).
 *
 * A request that names no page at all is left alone. It is the browser's own fetch for a page, its
 * tab icon, and the page cannot read what it fetches. Every request a page itself makes carries its
 * frame.
 */
export function ownListenerMediaVerdict (request: OwnListenerMediaRequest): 'allow' | 'cancel' {
  if (!isLoopbackUrl(request.url)) return 'allow'
  if (request.document.kind !== 'web') return 'allow'
  // A page loading from its own loopback origin, or opening a WebSocket to it, is same-origin, which no listener grant decides.
  if (originFromUrl(request.url.replace(/^ws(?=s?:)/, 'http')) === request.document.origin) return 'allow'
  if (!request.holdsListenGrant) return 'allow'
  let parsed: URL
  try {
    parsed = new URL(request.url)
  } catch {
    return 'cancel'
  }
  if (!OWN_HOSTS.has(parsed.hostname)) return 'cancel'
  const port = parsed.port === '' ? DEFAULT_PORTS[parsed.protocol] : Number(parsed.port)
  if (port === undefined) return 'cancel'
  if (request.holdsPort(port)) return 'allow'
  return request.connects !== undefined && connectGranted(request.connects, parsed.protocol, parsed.hostname, port) ? 'allow' : 'cancel'
}
