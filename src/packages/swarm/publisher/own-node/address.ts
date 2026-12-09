// The address of the Swarm node a person names, judged as written before anything is asked or kept. A node on this computer or a home network is
// reached directly, at an address the person typed as numbers (or `localhost`); any other address is https and goes by the person's route. A name
// is never taken to mean this computer or a network behind it: that is the person's to type as numbers, and the browser judges where a name leads at every dial. Pure over the record of found domains it is handed, the browser's own when none is.

import { classifyAddress, isPublicUnicast } from '../../../../broker/policy/address.js'
import { isInternetHost } from '../../../../protocols/servers/server-address.js'
import { displayEndpoint, isLocalLiteral } from '../../../../protocols/servers/endpoint-mask.js'
import { ADDRESS_WORDS } from './words.js'
import type { AddressRefusal } from './words.js'

/** Whether `host` is a name under a domain found for a proxy or a tunnel, which only its carrier looks up: the page cannot tell, so it asks nothing and the browser's per-dial check judges where a name leads. */
export type IsFoundName = (host: string) => boolean
const never: IsFoundName = () => false

export type NodeRoad = 'local' | 'route'

export const MAX_NODE_ADDRESS = 512

export type NodeAddress =
  | {
    readonly ok: true
    /** The address as an origin: scheme, host and port, with no path, credentials or query. */
    readonly url: string
    readonly road: NodeRoad
    /** How the address is shown on a screen, in a log or in a sentence: a key-like part of it hidden. */
    readonly display: string
    /** The port the person typed, or empty for the scheme's own. */
    readonly port: string
  }
  | { readonly ok: false, readonly refusal: AddressRefusal, readonly words: string }

const refuse = (refusal: AddressRefusal): NodeAddress => ({ ok: false, refusal, words: ADDRESS_WORDS[refusal] })

/** A name that only means something on this computer or a network, or that no resolver is asked about: a name under a found domain is its carrier's alone. */
function namesInside (host: string, found: IsFoundName): boolean {
  return host.endsWith('.') || found(host) || !isInternetHost(host) || host.endsWith('.orivon') || host === 'orivon'
}

export function parseNodeAddress (text: unknown, found: IsFoundName = never): NodeAddress {
  if (typeof text !== 'string') return refuse('not-an-address')
  const typed = text.trim()
  if (typed === '' || typed.length > MAX_NODE_ADDRESS || /\s/.test(typed)) return refuse('not-an-address')
  let url: URL
  try {
    url = new URL(typed)
  } catch {
    return refuse('not-an-address')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return refuse(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? 'scheme' : 'not-an-address')
  if (url.username !== '' || url.password !== '') return refuse('credentials')
  // `url.search` and `url.hash` are empty for a bare ? or #, so the typed text is read.
  if (typed.includes('?') || typed.includes('#')) return refuse('query')
  if (url.pathname.replace(/\/+$/, '') !== '') return refuse('path')
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const base = { url: url.origin, port: url.port }
  if (isLocalLiteral(url.hostname)) return { ok: true, ...base, road: 'local', display: displayEndpoint(base.url) }
  const literal = classifyAddress(host) !== 'unparseable'
  if (literal ? !isPublicUnicast(host) : namesInside(host, found)) return refuse(literal ? 'not-reachable' : 'inside-name')
  if (url.protocol === 'http:') return refuse('plain')
  return { ok: true, ...base, road: 'route', display: displayEndpoint(base.url) }
}
